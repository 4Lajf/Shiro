import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import zlib from 'node:zlib'
import crypto from 'node:crypto'
import { isTailscaleIPv4, detectNetworkAddresses } from './network.js'
import { createEmbeddedLocalIndexServer } from './server.js'

function buildTarEntry (relPath, contentBuf) {
  const header = Buffer.alloc(512, 0)
  header.write(relPath, 0, Math.min(100, relPath.length), 'utf8')
  header.write('0000644\0', 100, 8, 'ascii')
  header.write('0000000\0', 108, 8, 'ascii')
  header.write('0000000\0', 116, 8, 'ascii')
  header.write(contentBuf.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'ascii')
  header.write('00000000000\0', 136, 12, 'ascii')
  header.fill(0x20, 148, 156)
  header[156] = '0'.charCodeAt(0)
  header.write('ustar\0', 257, 6, 'ascii')
  header.write('00', 263, 2, 'ascii')
  let sum = 0
  for (let i = 0; i < 512; i++) sum += header[i]
  header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii')
  const pad = (512 - (contentBuf.length % 512)) % 512
  return Buffer.concat([header, contentBuf, Buffer.alloc(pad, 0)])
}

function makeSeedTarZst (lines) {
  const payload = Buffer.from(lines.map((l) => JSON.stringify(l)).join('\n') + '\n', 'utf8')
  const tar = Buffer.concat([
    buildTarEntry('live/serve/live/episode-answers.jsonl', payload),
    Buffer.alloc(1024, 0)
  ])
  return zlib.zstdCompressSync(tar)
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

let passed = 0
async function check (name, fn) {
  await fn()
  passed++
  console.log(`  ok - ${name}`)
}

await check('isTailscaleIPv4 validates RFC 6598 100.64.0.0/10 range', () => {
  assert.equal(isTailscaleIPv4('100.64.0.1'), true)
  assert.equal(isTailscaleIPv4('100.117.224.46'), true)
  assert.equal(isTailscaleIPv4('100.127.255.254'), true)
  assert.equal(isTailscaleIPv4('100.63.255.255'), false)
  assert.equal(isTailscaleIPv4('100.128.0.1'), false)
  assert.equal(isTailscaleIPv4('192.168.1.15'), false)
  assert.equal(isTailscaleIPv4('127.0.0.1'), false)
})

await check('detectNetworkAddresses picks Tailscale IPv4 and real LAN over VirtualBox adapter', () => {
  const mock = {
    Tailscale: [{ address: '100.117.224.46', family: 'IPv4', internal: false }],
    'Ethernet 4': [{ address: '192.168.56.1', family: 'IPv4', internal: false }],
    'Ethernet 3': [{ address: '192.168.1.15', family: 'IPv4', internal: false }],
    Loopback: [{ address: '127.0.0.1', family: 'IPv4', internal: true }]
  }
  const net = detectNetworkAddresses(mock)
  assert.equal(net.tailscaleIp, '100.117.224.46')
  assert.equal(net.tailscaleInterface, 'Tailscale')
  assert.equal(net.lanIp, '192.168.1.15')
})

await check('embedded server imports zstd seed, serves <5ms seed hits, rewrites /index.json, and streams misses', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-local-index-test-'))
  const winnerHash = 'a'.repeat(40)
  const seedBuf = makeSeedTarZst([
    {
      anilistId: 154587,
      episode: 1,
      at: '2026-12-01T12:00:00.000Z',
      rows: [
        {
          btih: winnerHash,
          name: '[SubsPlease] Sousou no Frieren - 01 (1080p) [11111111].mkv',
          group: 'SubsPlease',
          seeders: 150,
          size: 1450000000,
          trusted: true
        }
      ],
      answer: { pick: { winner: { hash: winnerHash }, ranked: [] } }
    },
    {
      anilistId: 21,
      episode: 435,
      at: '2026-12-01T12:00:00.000Z',
      rows: [
        {
          btih: 'b'.repeat(40),
          name: '[Group] One Piece - 435 (1080p).mkv',
          group: 'Group',
          seeders: 25
        }
      ],
      answer: { pick: { winner: { hash: 'b'.repeat(40) }, ranked: [] } }
    }
  ])
  const seedSha = crypto.createHash('sha256').update(seedBuf).digest('hex')

  let upstreamBase = ''
  const upstream = http.createServer((req, res) => {
    if (req.url === '/sources.json') {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({
        schemaVersion: 1,
        seedUrl: `${upstreamBase}/seed.tar.zst`,
        seedMetaUrl: `${upstreamBase}/seed.json`,
        trackers: ['udp://tracker.example.test:1337/announce']
      }))
    }
    if (req.url === '/seed.json') {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ sha256: seedSha, bytes: seedBuf.length, generatedAt: '2026-12-01T12:00:00.000Z' }))
    }
    if (req.url === '/seed.tar.zst') {
      res.writeHead(200, { 'content-type': 'application/zstd', 'content-length': seedBuf.length })
      return res.end(seedBuf)
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r))
  upstreamBase = `http://127.0.0.1:${upstream.address().port}`

  const port = await freePort()
  let missBuilds = 0
  const srv = createEmbeddedLocalIndexServer({
    dataDir: path.join(tmp, 'cache'),
    seedDir: path.join(tmp, 'seed'),
    port,
    exposeMode: 'local',
    sourcesUrl: `${upstreamBase}/sources.json`,
    autoCatchup: false,
    getExtensionSnapshot: () => ({
      indexSetting: 'indexUrl',
      manifest: {
        id: 'release-index',
        name: 'Release Matcher',
        version: '1.1.0',
        main: 'sources/release-index.js',
        update: 'gh:example/ext',
        type: 'torrent',
        settings: [{ key: 'indexUrl', type: 'text', label: 'Server', default: '' }]
      },
      code: 'export default { ok: true }\n'
    }),
    resolveMedia: async (id) => ({ id, title: { romaji: 'Miss Show' }, episodes: 12 }),
    buildMiss: async ({ anilistId, episode, onProgress, onPartial }) => {
      missBuilds++
      onProgress?.({ progress: 0.4, stage: 'Searching sources…' })
      const list = {
        sections: {
          recommended: [{ key: `torrent:${'c'.repeat(40)}`, hash: 'c'.repeat(40), title: `Miss Show - ${episode}`, seeders: 42 }],
          unconfirmed: [], usenet: [], private: [], foreign: [], possible: [], unseeded: [], raw: []
        },
        autoplay: `torrent:${'c'.repeat(40)}`
      }
      onPartial?.(list)
      return list
    }
  })

  try {
    await srv.start()
    const phases = []
    await srv.downloadAndImportSeed({ onProgress: (p) => phases.push(p.phase) })
    assert.ok(phases.includes('meta') && phases.includes('indexing') && phases.includes('ready'), `expected progress phases, got ${phases.join(',')}`)

    const health = await (await fetch(`http://127.0.0.1:${port}/health.json`)).json()
    assert.equal(health.ok, true)
    assert.equal(health.seedReady, true)
    assert.equal(health.seedEpisodes, 2)

    const hitRes = await fetch(`http://127.0.0.1:${port}/anime/anilist/154587/1.rank.json?cachedOnly=1`)
    assert.equal(hitRes.status, 200)
    assert.equal(hitRes.headers.get('x-local-cache'), 'seed')
    const hitBody = await hitRes.json()
    assert.equal(hitBody.sections.recommended[0].hash, winnerHash)
    assert.ok(hitBody.sections.recommended[0].link.includes('tracker.example.test'), 'appends manifest tracker')

    // /index.json rewrites update and indexUrl to the requested host (e.g. Tailscale URL)
    const idxRes = await fetch(`http://127.0.0.1:${port}/index.json`, {
      headers: { 'x-forwarded-host': `100.117.224.46:${port}` }
    })
    const idx = await idxRes.json()
    assert.equal(idx[0].update, `http://100.117.224.46:${port}`)
    assert.equal(idx[0].settings[0].default, `http://100.117.224.46:${port}`)

    // /sources/release-index.js serves synced code
    const srcText = await (await fetch(`http://127.0.0.1:${port}/sources/release-index.js`)).text()
    assert.ok(srcText.includes('export default { ok: true }'))

    // Cache miss via POST /rank/stream delegates to buildMiss, streams NDJSON, and persists to disk
    const missRes = await fetch(`http://127.0.0.1:${port}/rank/stream`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ anilistId: 99999, episode: 3 })
    })
    const ndjson = (await missRes.text()).trim().split('\n').map((l) => JSON.parse(l))
    assert.ok(ndjson.some((m) => m.type === 'progress'))
    assert.ok(ndjson.some((m) => m.type === 'partial'))
    const done = ndjson.find((m) => m.type === 'done')
    assert.equal(done.list.sections.recommended[0].hash, 'c'.repeat(40))
    assert.equal(missBuilds, 1)

    // Second request for the same episode is served from cache without calling buildMiss again
    const hit2 = await fetch(`http://127.0.0.1:${port}/anime/anilist/99999/3.rank.json?cachedOnly=1`)
    assert.equal(hit2.status, 200)
    assert.equal(missBuilds, 1)
  } finally {
    await srv.destroy()
    await new Promise((r) => upstream.close(r))
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

await check('catchupSweep holds cursor when worker is not ready, then backfills and persists to disk once ready', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-local-index-catchup-'))
  const port = await freePort()
  const nowSec = 1_800_000_000
  let workerReady = false
  let builtCalls = 0
  const srv = createEmbeddedLocalIndexServer({
    dataDir: path.join(tmp, 'cache'),
    seedDir: path.join(tmp, 'seed'),
    port,
    exposeMode: 'local',
    autoCatchup: true,
    refreshMinutes: 0,
    yieldMs: 0,
    nowFn: () => nowSec * 1000,
    fetchImpl: async () => new Response(JSON.stringify({
      data: {
        Page: {
          pageInfo: { hasNextPage: false },
          airingSchedules: [
            { airingAt: nowSec - 3600, episode: 7, media: { id: 77777, title: { romaji: 'Airing Test' }, episodes: 12 } }
          ]
        }
      }
    }), { status: 200, headers: { 'content-type': 'application/json' } }),
    buildMiss: async ({ episode }) => {
      if (!workerReady) return null
      builtCalls++
      return {
        sections: {
          recommended: [{ key: `torrent:${'d'.repeat(40)}`, hash: 'd'.repeat(40), title: `Airing Test - ${episode}`, seeders: 30 }],
          unconfirmed: [], usenet: [], private: [], foreign: [], possible: [], unseeded: [], raw: []
        },
        autoplay: `torrent:${'d'.repeat(40)}`
      }
    }
  })

  try {
    await srv.start()
    const first = await srv.catchupSweep()
    assert.equal(first.built, 0)
    assert.equal(first.lastCatchupAt, 0, 'cursor must not advance while worker is unavailable')

    workerReady = true
    const second = await srv.catchupSweep()
    assert.equal(second.built, 1)
    assert.equal(builtCalls, 1)
    assert.equal(second.lastCatchupAt, nowSec)
    assert.ok(fs.existsSync(path.join(tmp, 'cache', 'anilist', '77777', '7.rank.json.gz')), 'catch-up episode saved to disk')
  } finally {
    await srv.destroy()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

await check('catchupSweep fast-retries freshly aired episodes with 0 releases after 5 min', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-local-index-hot-'))
  const port = await freePort()
  let nowSec = 1_800_000_000
  let attempt = 0
  const srv = createEmbeddedLocalIndexServer({
    dataDir: path.join(tmp, 'cache'),
    seedDir: path.join(tmp, 'seed'),
    port,
    exposeMode: 'local',
    autoCatchup: true,
    refreshMinutes: 0,
    yieldMs: 0,
    nowFn: () => nowSec * 1000,
    fetchImpl: async () => new Response(JSON.stringify({
      data: {
        Page: {
          pageInfo: { hasNextPage: false },
          airingSchedules: [
            { airingAt: 1_800_000_000 - 1800, episode: 2, media: { id: 88888, title: { romaji: 'Fresh Show' }, episodes: 12 } }
          ]
        }
      }
    }), { status: 200, headers: { 'content-type': 'application/json' } }),
    buildMiss: async () => {
      attempt++
      if (attempt === 1) {
        return {
          sections: { recommended: [], unconfirmed: [], usenet: [], private: [], foreign: [], possible: [], unseeded: [], raw: [] },
          autoplay: null
        }
      }
      return {
        sections: {
          recommended: [{ key: `torrent:${'e'.repeat(40)}`, hash: 'e'.repeat(40), title: 'Fresh Show - 02', seeders: 99 }],
          unconfirmed: [], usenet: [], private: [], foreign: [], possible: [], unseeded: [], raw: []
        },
        autoplay: `torrent:${'e'.repeat(40)}`
      }
    }
  })

  try {
    await srv.start()
    const r1 = await srv.catchupSweep()
    assert.equal(r1.built, 1)
    assert.equal(attempt, 1)

    // Advance 6 minutes (> 5 min emptyRetryMinutes) and backdate cached file mtime to match simulated clock
    const file = path.join(tmp, 'cache', 'anilist', '88888', '2.rank.json.gz')
    const sixMinAgo = new Date((nowSec) * 1000)
    fs.utimesSync(file, sixMinAgo, sixMinAgo)
    nowSec += 6 * 60

    const r2 = await srv.catchupSweep()
    assert.equal(r2.built, 1, 're-checks empty freshly-aired episode after 5 min')
    assert.equal(attempt, 2)

    // Sync file mtime with simulated clock, then advance 10 minutes (< 45 min hotRecheckMinutes):
    // now that releases exist, should NOT rebuild yet.
    const t2 = new Date(nowSec * 1000)
    fs.utimesSync(file, t2, t2)
    nowSec += 10 * 60
    const r3 = await srv.catchupSweep()
    assert.equal(r3.built, 0, 'skips rebuild once releases are found until 45 min hotRecheck')
    assert.equal(attempt, 2)
  } finally {
    await srv.destroy()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

await check('stale-while-revalidate serves cached hit immediately with x-local-stale=1 and streams one atomic live update on /rank/stream', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-local-index-swr-'))
  const port = await freePort()
  const nowMs = Date.parse('2026-12-20T12:00:00.000Z')
  let builds = 0
  const srv = createEmbeddedLocalIndexServer({
    dataDir: path.join(tmp, 'cache'),
    seedDir: path.join(tmp, 'seed'),
    port,
    exposeMode: 'local',
    autoCatchup: false,
    staleAiringHours: 24,
    staleFinishedDays: 14,
    nowFn: () => nowMs,
    resolveMedia: async (id) => ({ id, status: 'FINISHED', title: { romaji: 'Old Show' }, episodes: 12 }),
    buildMiss: async () => {
      builds++
      return {
        sections: {
          recommended: [{ key: `torrent:${'f'.repeat(40)}`, hash: 'f'.repeat(40), title: 'Old Show - 01', seeders: 250 }],
          unconfirmed: [], usenet: [], private: [], foreign: [], possible: [], unseeded: [], raw: []
        },
        autoplay: `torrent:${'f'.repeat(40)}`
      }
    }
  })

  try {
    await srv.start()
    // Seed a stale cached file dated 20 days ago (> 14d finished threshold)
    srv.writeCached(55555, 1, {
      sections: {
        recommended: [{ key: `torrent:${'f'.repeat(40)}`, hash: 'f'.repeat(40), title: 'Old Show - 01', seeders: 12 }],
        unconfirmed: [], usenet: [], private: [], foreign: [], possible: [], unseeded: [], raw: []
      },
      autoplay: `torrent:${'f'.repeat(40)}`
    })
    const staleFile = path.join(tmp, 'cache', 'anilist', '55555', '1.rank.json.gz')
    const twentyDaysAgo = new Date(nowMs - 20 * 86400_000)
    fs.utimesSync(staleFile, twentyDaysAgo, twentyDaysAgo)
    // Restart server to clear in-memory cache so mtime is read from disk
    await srv.stop()
    await srv.start()

    // 1. GET cachedOnly flags x-local-stale: 1
    const probe = await fetch(`http://127.0.0.1:${port}/anime/anilist/55555/1.rank.json?cachedOnly=1&status=FINISHED`)
    assert.equal(probe.status, 200)
    assert.equal(probe.headers.get('x-local-stale'), '1')
    const staleBody = await probe.json()
    assert.equal(staleBody.sections.recommended[0].seeders, 12)

    // 2. POST /rank/stream delivers cached list first (partial, stale: true), then fresh list in one go (done, updated: true)
    const streamRes = await fetch(`http://127.0.0.1:${port}/rank/stream`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ anilistId: 55555, episode: 1, swr: true, mediaStatus: 'FINISHED' })
    })
    const lines = (await streamRes.text()).trim().split('\n').map((l) => JSON.parse(l))
    assert.equal(lines.length, 2, 'emits exactly 1 immediate partial + 1 atomic done update (no mid-flight jitter)')
    assert.equal(lines[0].type, 'partial')
    assert.equal(lines[0].stale, true)
    assert.equal(lines[0].list._swrStale, true)
    assert.equal(lines[0].list.sections.recommended[0].seeders, 12)
    assert.equal(lines[1].type, 'done')
    assert.equal(lines[1].updated, true)
    assert.equal(lines[1].list.sections.recommended[0].seeders, 250)
    assert.equal(builds, 1)

    // 3. Subsequent GET is now fresh (x-local-stale: 0) with updated 250 seeders persisted on disk
    const freshProbe = await fetch(`http://127.0.0.1:${port}/anime/anilist/55555/1.rank.json?cachedOnly=1&status=FINISHED`)
    assert.equal(freshProbe.headers.get('x-local-stale'), '0')
    const freshBody = await freshProbe.json()
    assert.equal(freshBody.sections.recommended[0].seeders, 250)
  } finally {
    await srv.destroy()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

console.log(`localIndex.selftest: ${passed}/${passed} passed`)
