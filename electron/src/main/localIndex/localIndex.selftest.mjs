import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import http from 'node:http'
import zlib from 'node:zlib'
import crypto from 'node:crypto'
import { isTailscaleIPv4, detectNetworkAddresses } from './network.js'
import { createEmbeddedLocalIndexServer, scrubLocalIndexError } from './server.js'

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

/**
 * One that is free, each only once, and of a row that hardly any other test running now has: of those the system hands out to every
 * program that asks for any, another one can have it a moment later.
 */
let nextPort = 20_000 + (process.pid % 290) * 100
async function freePort () {
  for (;;) {
    const port = nextPort++
    const isFree = await new Promise((resolve) => {
      const server = http.createServer()
      server.once('error', () => resolve(false))
      server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)))
    })
    if (isFree) return port
  }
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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-local-index-test-'))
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
    assert.ok(health.seedMeta && !JSON.stringify(health).includes('seedUrl'), 'where the snapshot came from stays on this device')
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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-local-index-catchup-'))
  const port = await freePort()
  const nowSec = 1_800_000_000
  let workerReady = false
  let builtCalls = 0
  let ahead = 200 * 86400
  const srv = createEmbeddedLocalIndexServer({
    dataDir: path.join(tmp, 'cache'),
    seedDir: path.join(tmp, 'seed'),
    port,
    exposeMode: 'local',
    autoCatchup: true,
    refreshMinutes: 0,
    yieldMs: 0,
    nowFn: () => (nowSec + ahead) * 1000,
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
    // The clock was wrong for a while: what it wrote down does not count once it is right again.
    workerReady = true
    assert.equal((await srv.catchupSweep()).lastCatchupAt, nowSec + ahead)
    ahead = 0
    workerReady = false
    fs.rmSync(path.join(tmp, 'cache', 'anilist'), { recursive: true, force: true })
    builtCalls = 0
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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-local-index-hot-'))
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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-local-index-swr-'))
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

await check('seed hits enrich card metadata (labels, terms, seedTier, resolution filtering) and keep finished shows fresh without auto-scraping', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-local-index-seed-enrich-'))
  const h1080 = '1'.repeat(40)
  const h720 = '2'.repeat(40)
  const seedBuf = makeSeedTarZst([
    {
      anilistId: 42424,
      episode: 1,
      at: '2026-11-09T00:00:00.000Z',
      rows: [
        {
          btih: h1080,
          name: '[Judas] Sample Show - 01 [1080p][HEVC x265 10bit][WEB-DL][AAC][Multi-Sub][CR] [DEADBEEF].mkv',
          group: 'Judas',
          seeders: 64,
          size: 320_000_000,
          remake: true,
          trusted: true
        },
        {
          btih: h720,
          name: '[SubsPlease] Sample Show - 01 (720p) [11223344].mkv',
          group: 'SubsPlease',
          seeders: 18,
          size: 700_000_000
        }
      ],
      answer: { pick: { winner: { hash: h1080 }, ranked: [] } }
    }
  ])
  const seedSha = crypto.createHash('sha256').update(seedBuf).digest('hex')
  let upstreamBase = ''
  const upstream = http.createServer((req, res) => {
    if (req.url === '/sources.json') {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ schemaVersion: 1, seedUrl: `${upstreamBase}/seed.tar.zst`, seedMetaUrl: `${upstreamBase}/seed.json`, trackers: [] }))
    }
    if (req.url === '/seed.json') {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ sha256: seedSha, bytes: seedBuf.length, generatedAt: '2026-11-09T00:00:00.000Z' }))
    }
    if (req.url === '/seed.tar.zst') {
      res.writeHead(200, { 'content-type': 'application/zstd', 'content-length': seedBuf.length })
      return res.end(seedBuf)
    }
    res.writeHead(404); res.end()
  })
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r))
  upstreamBase = `http://127.0.0.1:${upstream.address().port}`

  const port = await freePort()
  const nowMs = Date.parse('2026-12-20T12:00:00.000Z') // 41 days after 2026-11-09 seed
  let builds = 0
  const srv = createEmbeddedLocalIndexServer({
    dataDir: path.join(tmp, 'cache'),
    seedDir: path.join(tmp, 'seed'),
    port,
    exposeMode: 'local',
    sourcesUrl: `${upstreamBase}/sources.json`,
    autoCatchup: false,
    sparseSeedMinReleases: 0,
    nowFn: () => nowMs,
    resolveMedia: async (id) => ({ id, status: 'FINISHED', title: { romaji: 'Sample Show' }, episodes: 12 }),
    buildMiss: async () => {
      builds++
      return {
        sections: {
          recommended: [{ key: `torrent:${h1080}`, hash: h1080, title: 'Fresh Built', seeders: 99 }],
          unconfirmed: [], usenet: [], private: [], foreign: [], possible: [], unseeded: [], raw: []
        },
        autoplay: `torrent:${h1080}`
      }
    }
  })

  try {
    await srv.start()
    await srv.downloadAndImportSeed()

    // 1. Finished show from 41-day-old seed is NOT stale -> zero live scrape, rich metadata populated
    const finRes = await fetch(`http://127.0.0.1:${port}/rank/stream`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ anilistId: 42424, episode: 1, swr: true, mediaStatus: 'FINISHED' })
    })
    const finLines = (await finRes.text()).trim().split('\n').map((l) => JSON.parse(l))
    assert.equal(finLines.length, 1, 'finished seed hit completes in 1 instant done frame without triggering live scrape')
    assert.equal(finLines[0].type, 'done')
    assert.equal(builds, 0)

    const top = finLines[0].list.sections.recommended[0]
    assert.equal(top.hash, h1080)
    assert.equal(top.seedTier, 'good')
    assert.ok(top.labels.some((l) => l.text === 'Best'), 'populates Best label')
    assert.ok(top.labels.some((l) => l.text === 're-encode'), 'populates re-encode label')
    const termTexts = top.terms.map((t) => t.text)
    assert.ok(termTexts.includes('1080p'), `has 1080p term (${termTexts})`)
    assert.ok(termTexts.includes('WEB-DL'), `has WEB-DL term (${termTexts})`)
    assert.ok(termTexts.includes('HEVC'), `has HEVC term (${termTexts})`)
    assert.ok(termTexts.includes('10 Bit'), `has 10 Bit term (${termTexts})`)
    assert.ok(termTexts.includes('AAC'), `has AAC term (${termTexts})`)
    assert.ok(termTexts.includes('Multi Sub'), `has Multi Sub term (${termTexts})`)
    assert.ok(termTexts.includes('Crunchyroll'), `has Crunchyroll service term (${termTexts})`)
    assert.equal(top.displayName.includes('[Judas]'), false, 'strips leading [Group] from displayName')
    assert.equal(top.displayName.includes('DEADBEEF'), false, 'strips CRC32 checksum from displayName')

    // 2. Requesting 720p prioritizes the 720p seed row and reports wanted: '720'
    const res720 = await fetch(`http://127.0.0.1:${port}/anime/anilist/42424/1.rank.json?cachedOnly=1&status=FINISHED&resolution=720`)
    assert.equal(res720.headers.get('x-local-stale'), '0')
    const body720 = await res720.json()
    assert.equal(body720.resolution.wanted, '720')
    assert.equal(body720.resolution.matched, 1)
    assert.equal(body720.resolution.relaxed, false)
    assert.equal(body720.sections.recommended[0].hash, h720)

    // 3. Same 41-day-old seed hit for a RELEASING show IS still stale and revalidates
    const airProbe = await fetch(`http://127.0.0.1:${port}/anime/anilist/42424/1.rank.json?cachedOnly=1&status=RELEASING`)
    assert.equal(airProbe.headers.get('x-local-stale'), '1')

    // 4. Invalid resolution query param falls back cleanly instead of poisoning cache/echoing arbitrary input
    const badRes = await fetch(`http://127.0.0.1:${port}/anime/anilist/42424/1.rank.json?cachedOnly=1&status=FINISHED&resolution=999999`)
    const badBody = await badRes.json()
    assert.equal(badBody.resolution.wanted, '1080')
  } finally {
    await srv.destroy()
    await new Promise((r) => upstream.close(r))
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

await check('seed parser never misclassifies title numbers (Kaiju No. 8 - 12, Steins;Gate 0 - 05) as batches and strips Best from unseeded rows', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-local-index-batch-'))
  const hDeadWinner = '1'.repeat(40)
  const hLiveKaiju = '2'.repeat(40)
  const hLiveSteins = '3'.repeat(40)
  const hRealBatch = '4'.repeat(40)
  const seedBuf = makeSeedTarZst([
    {
      anilistId: 55555,
      episode: 12,
      at: '2026-11-09T00:00:00.000Z',
      rows: [
        { btih: hDeadWinner, name: '[Group] Transformers Prime - 12 (1080p).mkv', seeders: 0, size: 1_000_000_000 },
        { btih: hLiveKaiju, name: '[SubsPlease] Kaiju No. 8 - 12 (1080p) [12345678].mkv', seeders: 45, size: 1_400_000_000 },
        { btih: hLiveSteins, name: '[SubsPlease] Steins;Gate 0 - 05 (1080p) [87654321].mkv', seeders: 30, size: 1_200_000_000 },
        { btih: hRealBatch, name: '[Judas] Kaiju No. 8 (Season 1) [01-12] (1080p) [Batch]', seeders: 20, size: 12_000_000_000 }
      ],
      answer: { pick: { winner: { hash: hDeadWinner } } }
    }
  ])
  const seedSha = crypto.createHash('sha256').update(seedBuf).digest('hex')
  let upstreamBase = ''
  const upstream = http.createServer((req, res) => {
    if (req.url === '/sources.json') {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ schemaVersion: 1, seedUrl: `${upstreamBase}/seed.tar.zst`, seedMetaUrl: `${upstreamBase}/seed.json`, trackers: [] }))
    }
    if (req.url === '/seed.json') {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ sha256: seedSha, bytes: seedBuf.length, generatedAt: '2026-11-09T00:00:00.000Z' }))
    }
    if (req.url === '/seed.tar.zst') {
      res.writeHead(200, { 'content-type': 'application/zstd', 'content-length': seedBuf.length })
      return res.end(seedBuf)
    }
    res.writeHead(404); res.end()
  })
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r))
  upstreamBase = `http://127.0.0.1:${upstream.address().port}`
  const port = await freePort()
  const srv = createEmbeddedLocalIndexServer({
    dataDir: path.join(tmp, 'cache'),
    seedDir: path.join(tmp, 'seed'),
    port,
    exposeMode: 'local',
    sourcesUrl: `${upstreamBase}/sources.json`,
    autoCatchup: false
  })
  try {
    await srv.start()
    await srv.downloadAndImportSeed()
    const res = await fetch(`http://127.0.0.1:${port}/anime/anilist/55555/12.rank.json?cachedOnly=1&status=FINISHED`)
    const body = await res.json()
    const kaiju = body.sections.recommended.find((r) => r.hash === hLiveKaiju)
    const steins = body.sections.recommended.find((r) => r.hash === hLiveSteins)
    const batch = body.sections.recommended.find((r) => r.hash === hRealBatch)
    const dead = body.sections.unseeded.find((r) => r.hash === hDeadWinner)
    assert.equal(kaiju.episodesCovered, 1, 'Kaiju No. 8 - 12 must NOT be treated as a batch')
    assert.equal(kaiju.packSize, null)
    assert.equal(steins.episodesCovered, 1, 'Steins;Gate 0 - 05 must NOT be treated as a batch')
    assert.equal(batch.episodesCovered, 12, 'explicit [01-12] batch parses 12 episodes')
    assert.ok(batch.packSize && batch.packSize.perEpisode === 1_000_000_000)
    assert.equal(dead.type, 'alt', 'unseeded dead winner must NOT keep Best type/crown')
    assert.equal(dead.crown, null)
    assert.equal(dead.labels.some((l) => l.text === 'Best'), false)
    assert.equal(dead.terms.some((t) => t.text === 'Amazon'), false, '"Transformers Prime" must not get Amazon chip')
  } finally {
    await srv.destroy()
    await new Promise((r) => upstream.close(r))
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

await check('Android localIndex defaults autoCatchup: false and setAutoCatchup toggles cleanly', async () => {
  const { attachCapacitorLocalIndex } = await import('../../../../capacitor/src/background/localIndex.js')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-cap-local-index-'))
  const localDir = path.join(tmp, 'local-index')
  fs.mkdirSync(localDir, { recursive: true })
  // Simulate legacy Android config that persisted `autoCatchup: true` before low-friction mobile default.
  fs.writeFileSync(path.join(localDir, 'config.json'), JSON.stringify({ enabled: false, autoCatchup: true }), 'utf8')
  const handlers = new Map()
  const sent = []
  const channel = {
    on: (ev, fn) => handlers.set(ev, fn),
    send: (ev, payload) => sent.push({ ev, payload })
  }
  const ctrl = attachCapacitorLocalIndex(channel, () => tmp)
  try {
    const reqHandler = handlers.get('localIndex:req')
    await reqHandler({ reqId: 'r1', method: 'getStatus', payload: {} })
    const st1 = sent.find((m) => m.ev === 'localIndex:res' && m.payload?.reqId === 'r1')?.payload?.result
    assert.equal(st1?.config?.autoCatchup, false, 'Android localIndex must default/migrate autoCatchup to false')
    assert.equal(st1?.catchup?.enabled, false, 'embedded server catchup must be disabled on Android by default')

    await reqHandler({ reqId: 'r2', method: 'configure', payload: { autoCatchup: true, enabled: false } })
    const st2 = sent.find((m) => m.ev === 'localIndex:res' && m.payload?.reqId === 'r2')?.payload?.result
    assert.equal(st2?.config?.autoCatchup, true, 'explicit configure({ autoCatchup: true }) still works')
    assert.equal(st2?.catchup?.enabled, true, 'setAutoCatchup propagates to server status')

    // The code of one extension is never given out for another whose own is not there.
    const saved = () => JSON.parse(fs.readFileSync(path.join(localDir, 'extension-snapshot.json'), 'utf8'))
    const sync = (extensionKey, code) => reqHandler({ reqId: extensionKey, method: 'syncExtension', payload: { extensionKey, manifest: { id: extensionKey }, ...(code ? { code } : {}) } })
    await sync('one', 'code of one')
    await sync('one')
    assert.equal(saved().code, 'code of one')
    await sync('two')
    assert.deepEqual([saved().extensionKey, saved().code], ['two', null])
  } finally {
    await ctrl.destroy()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

await check('chunked zstd v2 seed leaves no uncompressed JSONL, auto-compacts legacy seeds, and purges residual files on disable', async () => {
  const { openSeedStore, compactLegacySeed, cleanupOrphanedSeedTemps, getDirectoryDiskBytes } = await import('./seedStore.js')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-local-index-v2-'))
  const seedDir = path.join(tmp, 'seed')
  const cacheDir = path.join(tmp, 'cache')
  const h1 = 'd'.repeat(40)
  const h2 = 'e'.repeat(40)

  // 1. Fresh v2 import with mixed non-empty + empty-row records + orphaned temp dir
  fs.mkdirSync(path.join(seedDir, '.seed-stage-crashed'), { recursive: true })
  fs.writeFileSync(path.join(seedDir, '.seed-stage-crashed', 'junk.tmp'), 'junk')
  const lines = [
    { anilistId: 100, episode: 1, rows: [], answer: { pick: { winner: null, ranked: [] } } },
    { anilistId: 100, episode: 2, at: '2026-12-10T00:00:00.000Z', rows: [{ btih: h1, name: '[SubsPlease] Show A - 02 (1080p).mkv', group: 'SubsPlease', seeders: 40, size: 1_200_000_000 }], answer: { pick: { winner: { hash: h1 }, ranked: [] } } },
    { anilistId: 200, episode: 1, at: '2026-12-10T00:00:00.000Z', rows: [{ btih: h2, name: '[Erai-raws] Show B - 01 [1080p].mkv', group: 'Erai-raws', seeders: 18, size: 1_100_000_000 }], answer: { pick: { winner: { hash: h2 }, ranked: [] } } }
  ]
  const seedBuf = makeSeedTarZst(lines)
  const seedSha = crypto.createHash('sha256').update(seedBuf).digest('hex')
  let upstreamBase = ''
  const upstream = http.createServer((req, res) => {
    if (req.url === '/sources.json') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ seedUrl: `${upstreamBase}/seed.tar.zst`, seedMetaUrl: `${upstreamBase}/seed.json`, trackers: [] })) }
    if (req.url === '/seed.json') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ sha256: seedSha, bytes: seedBuf.length })) }
    if (req.url === '/seed.tar.zst') { res.writeHead(200, { 'content-type': 'application/zstd', 'content-length': seedBuf.length }); return res.end(seedBuf) }
    res.writeHead(404); res.end()
  })
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r))
  upstreamBase = `http://127.0.0.1:${upstream.address().port}`
  const port = await freePort()
  const srv = createEmbeddedLocalIndexServer({ dataDir: cacheDir, seedDir, port, exposeMode: 'local', sourcesUrl: `${upstreamBase}/sources.json`, autoCatchup: false })
  try {
    assert.equal(fs.existsSync(path.join(seedDir, '.seed-stage-crashed')), false, 'orphaned .seed-stage-* dir swept at startup')
    await srv.start()
    await srv.downloadAndImportSeed()
    assert.equal(fs.existsSync(path.join(seedDir, 'live', 'serve', 'live', 'episode-answers.jsonl')), false, 'must NOT write uncompressed JSONL')
    assert.equal(fs.existsSync(path.join(seedDir, 'answers.blocks.zst')), true, 'writes answers.blocks.zst')
    assert.equal(fs.existsSync(path.join(seedDir, 'answers.blocks.idx.zst')), true, 'writes answers.blocks.idx.zst')
    const st = srv.getStatus()
    assert.equal(st.seedFormat, 'v2-blocks')
    assert.equal(st.seedEpisodes, 2, 'skips purely empty-row records')
    assert.ok(st.seedDiskBytes > 0 && st.seedDiskBytes < 10_000)

    const r1 = await (await fetch(`http://127.0.0.1:${port}/anime/anilist/100/2.rank.json?cachedOnly=1`)).json()
    assert.equal(r1.sections.recommended[0].hash, h1)
    const r2 = await (await fetch(`http://127.0.0.1:${port}/anime/anilist/200/1.rank.json?cachedOnly=1`)).json()
    assert.equal(r2.sections.recommended[0].hash, h2)

    // 2. purgeData wipes all seed + cached overlay files cleanly (0 bytes leftover)
    srv.writeCached(100, 2, r1)
    assert.ok(srv.getStatus().cachedFiles >= 1)
    srv.purgeData({ includeCache: true })
    assert.equal(getDirectoryDiskBytes(seedDir), 0, 'seedDir completely empty after purge')
    assert.equal(srv.getStatus().seedReady, false)
    assert.equal(srv.getStatus().cachedFiles, 0)

    // 3. Legacy unpacked JSONL compacts cleanly into v2 blocks and deletes legacy files
    const legacyDir = path.join(tmp, 'legacy-seed')
    const legacyAnswers = path.join(legacyDir, 'live', 'serve', 'live', 'episode-answers.jsonl')
    fs.mkdirSync(path.dirname(legacyAnswers), { recursive: true })
    const rawJsonl = lines.map((l) => JSON.stringify(l)).join('\n') + '\n'
    fs.writeFileSync(legacyAnswers, rawJsonl, 'utf8')
    fs.writeFileSync(path.join(legacyDir, 'answers.idx.json'), '{}', 'utf8')
    const comp = await compactLegacySeed(legacyDir)
    assert.equal(comp.compacted, true)
    assert.equal(fs.existsSync(path.join(legacyDir, 'live')), false, 'legacy live/ deleted after compaction')
    assert.equal(fs.existsSync(path.join(legacyDir, 'answers.idx.json')), false, 'legacy answers.idx.json deleted')
    const store = openSeedStore(legacyDir)
    assert.equal(store.ready, true)
    assert.equal(store.format, 'v2-blocks')
    assert.equal(store.readRawRecord(100, 2)?.rows?.[0]?.btih, h1)
    store.close()
    assert.equal(cleanupOrphanedSeedTemps(legacyDir), 0)
  } finally {
    await srv.destroy()
    await new Promise((r) => upstream.close(r))
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

await check('a snapshot in the old format answers while it is packed anew, and when that fails until another is here', async () => {
  const { buildAnswersIndex } = await import('./seedStore.js')
  const makeTemp = fs.mkdtempSync
  for (const isFailing of [false, true]) {
    const tmp = makeTemp(path.join(os.tmpdir(), 'shiro-local-index-old-'))
    const seedDir = path.join(tmp, 'seed')
    const answers = path.join(seedDir, 'live', 'serve', 'live', 'episode-answers.jsonl')
    fs.mkdirSync(path.dirname(answers), { recursive: true })
    fs.writeFileSync(answers, JSON.stringify({ anilistId: 100, episode: 2, at: '2026-12-10T00:00:00.000Z', rows: [{ btih: 'd'.repeat(40), name: '[SubsPlease] Show A - 02 (1080p).mkv', seeders: 40, size: 1 }], answer: { pick: { winner: null, ranked: [] } } }) + '\n')
    await buildAnswersIndex(answers, path.join(seedDir, 'answers.idx.json'))
    fs.writeFileSync(path.join(seedDir, 'seed-meta.json'), JSON.stringify({ sha256: 'a'.repeat(64), episodesIndexed: 1 }))
    let askedFor = 0
    const srv = createEmbeddedLocalIndexServer({ dataDir: path.join(tmp, 'cache'), seedDir, port: await freePort(), autoCatchup: false, fetchImpl: async () => { askedFor++; assert.ok(srv.readCached(100, 2), 'during the download'); return new Response('', { status: 503 }) } })
    if (isFailing) fs.mkdtempSync = (prefix, ...rest) => { if (String(prefix).includes('seed-stage-compact')) throw new Error('ENOSPC'); return makeTemp(prefix, ...rest) }
    try {
      assert.ok(srv.readCached(100, 2))
      const seen = []
      await srv.downloadAndImportSeed({ seedUrl: 'http://127.0.0.1:9/seed.tar.zst', onProgress: (p) => { if (p) seen.push(srv.getStatus().seedReady) } }).catch(() => {})
      assert.ok(seen.length && seen.every(Boolean), 'all the while')
      assert.ok(srv.readCached(100, 2), 'and afterwards')
      assert.deepEqual([askedFor > 0, srv.getStatus().seedFormat === 'v2-blocks'], [isFailing, !isFailing])
    } finally {
      fs.mkdtempSync = makeTemp
      await srv.destroy()
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  }
})

await check('upstream-first gateway with instant local emergency outage fallback and 24h additive delta sync', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-local-index-upstream-'))
  const upCache = path.join(tmp, 'up-cache')
  const upSeed = path.join(tmp, 'up-seed')
  const locCache = path.join(tmp, 'loc-cache')
  const locSeed = path.join(tmp, 'loc-seed')

  const upPort = await freePort()
  const locPort = await freePort()
  let fakeNow = 1_800_000_000_000

  const upstreamSrv = createEmbeddedLocalIndexServer({
    dataDir: upCache,
    seedDir: upSeed,
    port: upPort,
    exposeMode: 'local',
    autoCatchup: false,
    autoDeltaSync: false,
    nowFn: () => fakeNow
  })

  const makePayload = (hash, title) => ({
    v: 2,
    sections: {
      recommended: [{ hash, title, displayName: title, seeders: 99 }],
      unconfirmed: [],
      usenet: [],
      external: [],
      private: [],
      foreign: [],
      possible: [],
      unseeded: [],
      raw: [{ hash, title, seeders: 99 }]
    }
  })

  const hUp1 = '1'.repeat(40)
  const hUp2 = '2'.repeat(40)
  const hDelta = '3'.repeat(40)

  let localSrv = null
  try {
    await upstreamSrv.start()
    upstreamSrv.writeCached(154587, 1, makePayload(hUp1, '[SubsPlease] Frieren - 01.mkv'))
    upstreamSrv.writeCached(154587, 2, makePayload(hUp2, '[SubsPlease] Frieren - 02.mkv'))

    localSrv = createEmbeddedLocalIndexServer({
      dataDir: locCache,
      seedDir: locSeed,
      port: locPort,
      exposeMode: 'local',
      upstreamUrl: `http://127.0.0.1:${upPort}`,
      autoCatchup: false,
      autoDeltaSync: false,
      upstreamTimeoutMs: 1200,
      upstreamCooldownMs: 60_000,
      deltaSyncIntervalHours: 24,
      nowFn: () => fakeNow
    })
    await localSrv.start()

    // 1. Upstream-first hit writes through to local cache and serves upstream data
    const rUp = await fetch(`http://127.0.0.1:${locPort}/anime/anilist/154587/1.rank.json?cachedOnly=1`)
    assert.equal(rUp.status, 200)
    assert.equal(rUp.headers.get('x-local-cache'), 'upstream')
    const bUp = await rUp.json()
    assert.equal(bUp.sections.recommended[0].hash, hUp1)
    assert.ok(localSrv.getStatus().cachedFiles >= 1, 'write-through cached upstream episode locally')

    // 2. Additive delta sync pulls remaining episode(s) in one request and advances cursor
    const sync1 = await localSrv.syncDelta({ force: true })
    assert.equal(sync1.ok, true)
    assert.equal(sync1.synced, 1, 'the one that was not here yet')
    for (const ep of [1, 2]) assert.ok(localSrv.readCached(154587, ep))
    assert.equal(localSrv.getStatus().deltaSync.totalSynced, 1)
    assert.ok(localSrv.getStatus().deltaSync.lastSyncAt)

    // Subsequent non-forced sync within 24h is skipped cleanly
    const syncFresh = await localSrv.syncDelta({ force: false })
    assert.equal(syncFresh.skipped, 'fresh')

    // Add a 3rd episode later and advance clock by 25h -> additive sync downloads ONLY the 1 new episode
    await new Promise((r) => setTimeout(r, 30))
    fakeNow += 25 * 3600_000
    upstreamSrv.writeCached(154587, 3, makePayload(hDelta, '[SubsPlease] Frieren - 03.mkv'))
    const sync2 = await localSrv.syncDelta({ force: false })
    assert.equal(sync2.ok, true)
    assert.equal(sync2.synced, 1, '24h additive sync only downloads newly modified episode')

    // 3. Simulate full upstream server outage -> local server falls back instantly to emergency cache
    await upstreamSrv.stop()
    const rOutage = await fetch(`http://127.0.0.1:${locPort}/anime/anilist/154587/3.rank.json?cachedOnly=1`)
    assert.equal(rOutage.status, 200, 'serves 200 from local emergency cache during upstream outage')
    assert.equal(rOutage.headers.get('x-local-cache'), 'emergency-fallback')
    const bOutage = await rOutage.json()
    assert.equal(bOutage.sections.recommended[0].hash, hDelta)
    assert.equal(localSrv.getStatus().upstream.status, 'degraded')

    // Second request while circuit breaker is tripped returns in <50ms without waiting on upstream
    const t0 = Date.now()
    const rFast = await fetch(`http://127.0.0.1:${locPort}/anime/anilist/154587/2.rank.json?cachedOnly=1`)
    const dt = Date.now() - t0
    assert.equal(rFast.status, 200)
    assert.equal(rFast.headers.get('x-local-cache'), 'emergency-fallback')
    assert.ok(dt < 250, `circuit breaker fallback should be instant (got ${dt}ms)`)

    // POST /rank also falls back cleanly during outage
    const rPost = await fetch(`http://127.0.0.1:${locPort}/rank`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ anilistId: 154587, episode: 2 })
    })
    assert.equal(rPost.status, 200)
    assert.equal((await rPost.json()).sections.recommended[0].hash, hUp2)
  } finally {
    if (localSrv) await localSrv.destroy()
    await upstreamSrv.destroy()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

// —— An upstream index that answers exactly what each test tells it to ——
const askRank = (base, path, resolution) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode: 1, mediaStatus: 'RELEASING', prefs: { resolution } }) }).then((res) => res.text())
const askRankOf = (base, episode) => fetch(`${base}/rank`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode }) }).then((res) => res.text())
const askRankStream = (base, episode) => fetch(`${base}/rank/stream`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode }) }).then((res) => res.text())
let purge = () => {}
const many = (title) => ({ ...listOf(title), sections: { recommended: Array.from({ length: 12 }, (_, i) => ({ title: `${title} ${i}`, hash: String(i).padStart(40, 'a') })) } })
async function withUpstream (reply, run, opts = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-local-index-sync-'))
  const asked = []
  const up = http.createServer((req, res) => { asked.push(req.url); reply(req, res, asked) })
  await new Promise((resolve) => up.listen(0, '127.0.0.1', resolve))
  const srv = createEmbeddedLocalIndexServer({
    dataDir: path.join(tmp, 'cache'),
    seedDir: path.join(tmp, 'seed'),
    port: await freePort(),
    upstreamUrl: `http://127.0.0.1:${up.address().port}/private-path`,
    autoCatchup: false,
    autoDeltaSync: false,
    yieldMs: 0,
    ...opts
  })
  try {
    const st = await srv.start()
    await run({ srv, base: st.localUrl, asked, tmp, server: `http://127.0.0.1:${up.address().port}` })
  } finally {
    await srv.destroy()
    up.closeAllConnections?.()
    await new Promise((resolve) => up.close(resolve))
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}
// In the shape lists really have (SeedStore.getRankPayload, the extension's matcher): `resolution` is what the sorting found.
const listOf = (title, builtAt) => ({ builtAt, sections: { recommended: [{ hash: 'a'.repeat(40), title }], unconfirmed: [], usenet: [], private: [], foreign: [], possible: [], unseeded: [], raw: [] }, autoplay: null, hiddenRevisions: 0, resolution: { relaxed: false, matched: 1, wanted: '1080' } })
const epLine = (ep, mtimeMs, builtAt = new Date(mtimeMs).toISOString()) => JSON.stringify({ type: 'ep', id: 7, ep, mtimeMs, payload: listOf(`ep ${ep}`, builtAt) })
const doneLine = (nextSince, hasMore) => JSON.stringify({ type: 'done', nextSince, hasMore })
const sinceOf = (url) => Number(new URL(url, 'http://x').searchParams.get('since'))

await check('a synced list keeps the time it was built, in memory and after a restart', async () => {
  const day = 86400_000
  const built = Date.now() - 5 * day
  await withUpstream((req, res) => { res.end([epLine(1, built), doneLine(built, false)].join('\n')) }, async ({ srv, base }) => {
    assert.equal((await srv.syncDelta()).ok, true)
    srv.setUpstreamUrl('')
    const look = async () => (await fetch(`${base}/anime/anilist/7/1.rank.json?status=RELEASING&noRevalidate=1`)).headers
    assert.equal((await look()).get('x-local-stale'), '1', 'five days old, so it is refreshed rather than taken for new')
    await srv.start()
    assert.equal((await look()).get('x-local-stale'), '1', 'the same when read back from disk')
  })
})

await check('a sync cut short keeps what arrived and is tried again within the hour, not a day later', async () => {
  for (const tail of [[], ['{"type":"ep","id":7,"ep":3,"pay'], ['{"type":"ep","id":7,"ep":3,"pay', doneLine(9000, false)]]) {
    let cut = true
    await withUpstream((req, res) => {
      if (cut) return res.end([epLine(1, 1000), epLine(2, 2000), ...tail].join('\n'))
      res.end([epLine(3, 3000), doneLine(3000, false)].join('\n'))
    }, async ({ srv, asked }) => {
      const first = await srv.syncDelta()
      assert.equal(first.ok, false)
      assert.equal(srv.getStatus().deltaSync.lastSyncAt, null, 'the day is not marked as done')
      assert.ok(srv.readCached(7, 2), 'what arrived is kept')
      cut = false
      const second = await srv.syncDelta()
      assert.deepEqual([second.ok, second.synced], [true, 1])
      assert.equal(sinceOf(asked.at(-1)), 1999, 'it goes on from the last episode that arrived, asking for its moment again')
      assert.ok(srv.readCached(7, 3), 'the episode the cut lost is there')
    })
  }
})

await check('a sync cut between two episodes saved in the same millisecond loses neither', async () => {
  const all = [[1, 1000], [2, 2000], [3, 2000]]
  let cut = true
  await withUpstream((req, res) => {
    const lines = all.filter(([, at]) => at > sinceOf(req.url)).map(([ep, at]) => epLine(ep, at))
    res.end((cut ? lines.slice(0, 2) : [...lines, doneLine(2000, false)]).join('\n'))
  }, async ({ srv }) => {
    assert.equal((await srv.syncDelta()).ok, false)
    cut = false
    assert.equal((await srv.syncDelta()).ok, true)
    assert.ok(srv.readCached(7, 2) && srv.readCached(7, 3))
  })
})

await check('a connection that drops or stalls in the middle keeps what arrived, plain and gzipped', async () => {
  for (const packed of [false, true]) {
    let cut = true
    await withUpstream((req, res) => {
      const left = [1, 2, 3].filter((ep) => ep * 1000 > sinceOf(req.url)).map((ep) => epLine(ep, ep * 1000))
      if (!cut) return res.end([...left, doneLine(3000, false)].join('\n'))
      const out = packed ? zlib.createGzip() : res
      if (packed) { res.setHeader('content-encoding', 'gzip'); out.pipe(res) }
      out.write(left.slice(0, 2).join('\n') + '\n{"type":"ep","id":7,"ep":3,"pay')
      if (packed) out.flush()
      setTimeout(() => res.destroy(), 700)
    }, async ({ srv, asked }) => {
      const first = await srv.syncDelta()
      assert.deepEqual([first.ok, first.synced], [false, 2], packed ? 'gzipped' : 'plain')
      cut = false
      assert.deepEqual([(await srv.syncDelta()).ok, sinceOf(asked.at(-1))], [true, 1999])
      assert.ok(srv.readCached(7, 3))
      // Cut again when asked for by hand on a day already done: it is not left for the next day.
      cut = true
      assert.equal((await srv.syncDelta({ force: true })).ok, false)
      assert.notEqual((await srv.syncDelta()).skipped, 'fresh')
    })
  }
})

await check('a slow sync is no outage as long as lists keep coming, and is given up once they do not', async () => {
  let stalls = false
  let later = 0
  await withUpstream((req, res) => {
    if (!req.url.includes('/sync/')) return res.end(JSON.stringify(listOf('theirs')))
    let ep = Math.floor(sinceOf(req.url) / 1000)
    const next = () => {
      if (res.destroyed) return
      ep++
      if (stalls ? ep % 10 === 5 : ep === 12) return stalls ? undefined : res.end(doneLine(11_000, false))
      res.write(`${epLine(ep, ep * 1000)}\n`)
      setTimeout(next, 150)
    }
    next()
  }, async ({ srv, base }) => {
    const slow = await srv.syncDelta({ force: true })
    assert.deepEqual([slow.ok, slow.synced], [true, 11], 'longer than it may be silent for')
    stalls = true
    const stalled = await srv.syncDelta({ force: true })
    assert.deepEqual([stalled.ok, stalled.synced > 0], [false, true])
    assert.equal(srv.getStatus().upstream.status, 'ok')
    assert.ok((await askRankOf(base, 99)).includes('theirs'), 'it is asked for other lists all the same')
    const { cursorMs } = srv.getStatus().deltaSync
    assert.ok(cursorMs > 11_000)
  }, { syncIdleMs: 700, nowFn: () => Date.now() + later })
  // One that brings nothing at all is away.
  await withUpstream((req, res) => { res.write('\n') }, async ({ srv }) => {
    assert.equal((await srv.syncDelta({ force: true })).ok, false)
    assert.equal(srv.getStatus().upstream.status, 'degraded')
  }, { syncIdleMs: 300 })
  // One that has said everything is not waited for, also when something in between keeps the connection open.
  await withUpstream((req, res) => { res.write(`${JSON.stringify({ type: 'ep', id: 7, ep: 1, mtimeMs: 5, payload: listOf('theirs') })}\n${doneLine(5, false)}\n`) }, async ({ srv }) => {
    const { ok, synced } = await srv.syncDelta({ force: true })
    assert.deepEqual({ ok, synced }, { ok: true, synced: 1 })
  }, { syncIdleMs: 700 })
})

await check('a page of lists is sent as it is read, and no longer than someone takes it', async () => {
  await withUpstream(() => {}, async ({ srv, base }) => {
    const big = { ...listOf('x'), noise: Array.from({ length: 20_000 }, () => Math.random().toString(36)) }
    for (let ep = 1; ep <= 40; ep++) srv.writeCached(7, ep, big)
    for (const encoding of ['identity', 'gzip']) {
      const res = await fetch(`${base}/sync/delta.ndjson?since=0`, { headers: { 'accept-encoding': encoding } })
      assert.equal(res.headers.get('content-encoding'), encoding === 'gzip' ? 'gzip' : null)
      const lines = (await res.text()).trim().split('\n').map((line) => JSON.parse(line))
      assert.deepEqual([lines.length, lines.at(-1).type, lines.at(-1).count], [41, 'done', 40])
    }
    const read = fs.readFileSync
    let files = 0
    fs.readFileSync = (...args) => { if (/rank\.json\.gz$/.test(String(args[0]))) files++; return read(...args) }
    try {
      const leaves = new AbortController()
      const res = await fetch(`${base}/sync/delta.ndjson?since=0`, { signal: leaves.signal, headers: { 'accept-encoding': 'identity' } })
      await res.body.getReader().read()
      await new Promise((resolve) => setTimeout(resolve, 300))
      leaves.abort()
      await new Promise((resolve) => setTimeout(resolve, 300))
      assert.ok(files > 0 && files < 40, `${files} files read`)
    } finally { fs.readFileSync = read }
  })
})

await check('a very old index catches up over several looks instead of stopping for a day', async () => {
  const last = 7
  await withUpstream((req, res) => {
    const next = Math.floor(sinceOf(req.url) / 1000) + 1
    res.end([epLine(next, next * 1000), doneLine(next * 1000, next < last)].join('\n'))
  }, async ({ srv }) => {
    const first = await srv.syncDelta({ maxPages: 3 })
    assert.deepEqual([first.synced, first.moreWaiting], [3, true])
    const second = await srv.syncDelta({ maxPages: 3 })
    assert.equal(second.skipped, undefined, 'the next look is not turned away as already done')
    assert.equal((await srv.syncDelta({ maxPages: 3 })).moreWaiting, false)
    assert.ok(srv.readCached(7, last))
    assert.equal((await srv.syncDelta()).skipped, 'fresh')
  })
  // Asked for by hand on a day already done: what is left over is not put off to the next day either.
  let grown = false
  await withUpstream((req, res) => {
    const next = Math.floor(sinceOf(req.url) / 1000) + 1
    res.end(grown ? [epLine(next, next * 1000), doneLine(next * 1000, true)].join('\n') : doneLine(0, false))
  }, async ({ srv }) => {
    assert.equal((await srv.syncDelta()).ok, true)
    grown = true
    assert.equal((await srv.syncDelta({ force: true, maxPages: 2 })).moreWaiting, true)
    assert.equal((await srv.syncDelta({ maxPages: 2 })).synced, 2)
  })
})

await check('a list this device built later than the server is not replaced by the older one', async () => {
  const day = 86400_000
  await withUpstream((req, res) => { res.end([epLine(1, Date.now() - 5 * day), epLine(2, Date.now() - 5 * day), doneLine(Date.now() - 5 * day, false)].join('\n')) }, async ({ srv, asked }) => {
    srv.writeCached(7, 1, listOf('built here'))
    srv.writeCached(7, 2, listOf('older still', new Date(Date.now() - 9 * day).toISOString()), { fromUpstream: true })
    const sync = await srv.syncDelta()
    assert.deepEqual([sync.ok, sync.synced], [true, 1])
    assert.equal(JSON.parse(srv.readCached(7, 1).json).sections.recommended[0].title, 'built here')
    assert.equal(JSON.parse(srv.readCached(7, 2).json).sections.recommended[0].title, 'ep 2')
    await srv.syncDelta({ force: true })
    assert.ok(sinceOf(asked.at(-1)) > 0, 'and it is not asked for again')
  })
  // A list without a date is as old as its file, not new.
  const undated = (ep) => JSON.stringify({ type: 'ep', id: 7, ep, mtimeMs: Date.now() - 5 * day, payload: { ...listOf('undated'), builtAt: undefined } })
  await withUpstream((req, res) => { res.end([undated(1), undated(2), doneLine(Date.now() - 5 * day, false)].join('\n')) }, async ({ srv }) => {
    srv.writeCached(7, 1, listOf('built here'))
    await srv.syncDelta()
    assert.equal(JSON.parse(srv.readCached(7, 1).json).sections.recommended[0].title, 'built here')
    assert.ok(Date.parse(JSON.parse(srv.readCached(7, 2).json).builtAt) < Date.now() - 4 * day)
  })
})

let later = 0
await check('opening an episode never puts an older list of the server over a newer one built here', async () => {
  const older = { ...listOf('from the server'), builtAt: new Date(Date.now() - 7 * 86400_000).toISOString() }
  const answer = (req, res) => {
    res.setHeader('content-type', 'application/json')
    res.end(req.url.startsWith('/private-path/rank/stream') ? JSON.stringify({ type: 'done', list: older }) + '\n' : JSON.stringify(older))
  }
  const ask = (path) => (base) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode: 1 }) })
  for (const open of [(base) => fetch(`${base}/anime/anilist/7/1.rank.json`), ask('/rank'), ask('/rank/stream')]) {
    await withUpstream(answer, async ({ srv, base }) => {
      srv.writeCached(7, 1, listOf('built here'))
      const shown = await (await open(base)).text()
      assert.ok(shown.includes('built here') && !shown.includes('from the server'), shown.slice(0, 200))
      assert.ok(srv.readCached(7, 1).json.includes('built here'))
    })
  }
})

await check('a list without a date only takes the place of another without one, and an older server that answers is no longer refused', async () => {
  let text = 'first'
  let lost = false
  let builtAt
  let more = {}
  let status = 200
  await withUpstream((req, res) => {
    res.setHeader('content-type', status === 403 ? 'text/html' : 'application/json')
    res.statusCode = req.url.includes('/sync/') ? (status === 403 ? 403 : 404) : status
    res.end(JSON.stringify({ ...listOf(text), builtAt, ...more }))
  }, async ({ srv, base }) => {
    const open = async (ep) => (await (await fetch(`${base}/anime/anilist/7/${ep}.rank.json`)).text())
    srv.writeCached(7, 1, listOf('built here'))
    assert.ok((await open(1)).includes('built here'))
    assert.ok((await open(2)).includes('first'))
    text = 'second'
    assert.ok((await open(2)).includes('second'))
    text = 'passed on'
    more = { undated: true, builtAt: new Date(Date.now() + later).toISOString() }
    assert.ok((await open(1)).includes('built here'), 'nor one that another index saved without a date')
    more = {}
    text = 'dated'
    builtAt = new Date(Date.now() - 60_000).toISOString()
    assert.ok((await open(2)).includes('dated'), 'one with a date takes its place')
    builtAt = undefined
    status = 403
    for (let i = 0; i < 2; i++) { await srv.syncDelta({ force: true }); later += 5 * 60_000 }
    assert.equal(srv.getStatus().upstream.status, 'refused')
    lost = true
    await open(3)
    await srv.syncDelta({ force: true })
    assert.equal(srv.getStatus().upstream.status, 'refused', 'a lost connection does not make the address good again')
    lost = false
    status = 200
    await srv.syncDelta({ force: true })
    assert.equal(srv.getStatus().upstream.status, 'ok')
  }, { nowFn: () => Date.now() + later, fetchImpl: (url, init) => { if (lost) throw new TypeError('fetch failed'); return fetch(url, init) } })
})

await check('what little was found in an outage gives way to the fuller list once the server is back', async () => {
  const release = (n) => ({ key: `torrent:${n}`, hash: String(n).padStart(40, '0'), title: `release ${n}` })
  const full = { ...listOf('x'), builtAt: new Date(Date.now() - 10 * 86400_000).toISOString(), sections: { recommended: Array.from({ length: 40 }, (_, n) => release(n)), raw: [] } }
  for (const found of [0, 2]) {
    await withUpstream((req, res) => { res.setHeader('content-type', 'application/json'); res.end(req.url.includes('/rank/stream') ? JSON.stringify({ type: 'done', list: full }) + '\n' : JSON.stringify(full)) }, async ({ srv, base }) => {
      const few = () => srv.writeCached(7, 1, { ...listOf('x'), sections: { recommended: Array.from({ length: found }, (_, n) => release(n)), raw: [release(1), release(2)] } })
      few()
      assert.equal((await (await fetch(`${base}/anime/anilist/7/1.rank.json`)).json()).sections.recommended.length, 40)
      srv.purgeData()
      few()
      const streamed = await (await fetch(`${base}/rank/stream`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode: 1 }) })).text()
      assert.equal(JSON.parse(streamed.trim().split('\n').at(-1)).list.sections.recommended.length, 40)
    })
  }
})

await check('another key at the same server is tried at once, and one that is no use is not asked every few minutes', async () => {
  later = 0
  await withUpstream((req, res) => { if (req.url.startsWith('/private-path')) res.end(doneLine(0, false)); else { res.statusCode = 403; res.end() } }, async ({ srv, asked, server }) => {
    assert.equal((await srv.syncDelta()).ok, true)
    assert.equal((await srv.syncDelta()).skipped, 'fresh')
    srv.setUpstreamUrl(`${server}/other-key`)
    assert.equal((await srv.syncDelta()).ok, false)
    assert.equal(srv.getStatus().upstream.status, 'refused')
    later = 40 * 60_000
    const before = asked.length
    for (let i = 0; i < 5; i++) { await srv.catchupSweep(); later += 3 * 60_000 }
    assert.equal(asked.length - before, 1)
  }, {
    autoCatchup: true, autoDeltaSync: true, refreshMinutes: 0, nowFn: () => Date.now() + later, buildMiss: async () => listOf('new'),
    fetchImpl: async (url, init) => (/anilist\.co/i.test(String(url)) ? new Response(JSON.stringify({ data: { Page: { pageInfo: { hasNextPage: false }, airingSchedules: [] } } }), { headers: { 'content-type': 'application/json' } }) : fetch(url, init))
  })
})

await check('another resolution comes from the server even where the newer list of this device is kept', async () => {
  const other = { ...listOf('720p from the server'), builtAt: new Date(Date.now() - 86400_000).toISOString() }
  const post = (path) => (base) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode: 1, prefs: { resolution: '720' } }) })
  for (const open of [(base) => fetch(`${base}/anime/anilist/7/1.rank.json?resolution=720`), post('/rank'), post('/rank/stream')]) {
    await withUpstream((req, res) => { res.setHeader('content-type', 'application/json'); res.end(req.url.includes('/rank/stream') ? JSON.stringify({ type: 'done', list: other }) + '\n' : JSON.stringify(other)) }, async ({ srv, base }) => {
      srv.writeCached(7, 1, listOf('built here'))
      assert.ok((await (await open(base)).text()).includes('720p from the server'))
      assert.ok(srv.readCached(7, 1).json.includes('built here'))
    })
  }
})

await check('and a list saved for another resolution is not given to whoever asks for 1080p', async () => {
  const answers = { 720: { ...listOf('server 720'), builtAt: new Date(Date.now() - 1000).toISOString() }, 1080: { ...listOf('server 1080'), builtAt: new Date(Date.now() - 86400_000).toISOString() } }
  const post = (base, path, resolution) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode: 1, prefs: { resolution } }) }).then((res) => res.text())
  for (const path of ['/rank', '/rank/stream']) {
    let down = false
    await withUpstream(() => {}, async ({ srv, base }) => {
      await post(base, path, '720')
      assert.ok((await post(base, path, '1080')).includes('server 1080'), path)
      srv.purgeData()
      down = true
      assert.ok((await post(base, path, '720')).includes('built 720'))
      down = false
      later += 10 * 60_000
      assert.ok((await post(base, path, '1080')).includes('server 1080'), `${path} after an outage`)
    }, {
      nowFn: () => Date.now() + later,
      resolveMedia: async (id) => ({ id }),
      buildMiss: async ({ resolution }) => listOf(`built ${resolution}`),
      fetchImpl: async (url, init) => {
        if (down) throw new TypeError('fetch failed')
        const list = answers[JSON.parse(init.body).prefs.resolution]
        return new Response(String(url).includes('/rank/stream') ? JSON.stringify({ type: 'done', list }) + '\n' : JSON.stringify(list), { headers: { 'content-type': 'application/json' } })
      }
    })
  }
})

await check('a list for another resolution never takes the place of the one for 1080p, on this device or a paired one', async () => {
  const at = Date.now()
  await withUpstream((req, res) => {
    const resolution = new URL(req.url, 'http://x').searchParams.get('resolution') || '1080'
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ ...listOf(`server ${resolution}`), builtAt: new Date(at - (resolution === '720' ? 1000 : 60_000)).toISOString() }))
  }, async ({ base }) => {
    const get = (ep, query) => fetch(`${base}/anime/anilist/7/${ep}.rank.json?${query}`).then((res) => res.text())
    await get(1, 'resolution=1080')
    assert.ok((await get(1, 'resolution=720')).includes('server 720'))
    assert.ok((await get(1, 'resolution=1080&noUpstream=1')).includes('server 1080'))
    await get(2, 'resolution=720')
    const passedOn = await (await fetch(`${base}/sync/delta.ndjson?since=0`)).text()
    assert.ok(passedOn.includes('server 1080') && !passedOn.includes('server 720'))
  })
})

await check('nor does one built here, and what the sorting found stays in the list', async () => {
  await withUpstream(() => {}, async ({ srv, base }) => {
    srv.writeCached(7, 1, listOf('old 1080', new Date(Date.now() - 5 * 86400_000).toISOString()), { fromUpstream: true })
    const ask = (resolution) => fetch(`${base}/rank/stream`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode: 1, mediaStatus: 'RELEASING', prefs: { resolution } }) }).then((res) => res.text())
    assert.ok((await ask('720')).includes('built 720'))
    const title = (resolution) => JSON.parse(srv.readCached(7, 1, resolution).json).sections.recommended[0].title
    assert.deepEqual([title('1080'), title('720'), title('')], ['old 1080', 'built 720', 'old 1080'])
    assert.deepEqual(JSON.parse(srv.readCached(7, 1, '720').json).resolution, { relaxed: false, matched: 1, wanted: '1080' })
    srv.purgeData()
    assert.equal(srv.readCached(7, 1, '720'), null, 'clearing takes every list')
    await ask('720')
    assert.ok((await ask('1080')).includes('built 1080'))
    assert.ok((await (await fetch(`${base}/anime/anilist/7/9.rank.json?resolution=720`)).text()).includes('built 720'))
  }, { upstreamUrl: '', resolveMedia: async (id) => ({ id, status: 'RELEASING' }), buildMiss: async ({ resolution }) => listOf(`built ${resolution}`) })
})


await check('what was found for 1080p since then is shown for another resolution too, and its own list is built again', async () => {
  for (const open of [(base) => askRank(base, '/rank', '720'), (base) => fetch(`${base}/anime/anilist/7/1.rank.json?resolution=720`).then((res) => res.text())]) {
    const built = []
    await withUpstream(() => {}, async ({ srv, base }) => {
      srv.writeCached(7, 1, listOf('early 720', new Date(Date.now() - 7 * 3600_000).toISOString()), { fromUpstream: true, resolution: '720' })
      srv.writeCached(7, 1, many('later 1080'))
      assert.ok((await open(base)).includes('later 1080 11'))
      for (let i = 0; i < 100 && !(await open(base)).includes('built 720 11'); i++) await new Promise((r) => setTimeout(r, 10))
      assert.ok((await open(base)).includes('built 720 11'))
      assert.deepEqual(built, ['720'])
      srv.writeCached(7, 1, listOf('little 1080'))
      assert.ok((await open(base)).includes('built 720 11'), 'a later one with less in it changes nothing')
    }, { upstreamUrl: '', resolveMedia: async (id) => ({ id, status: 'RELEASING' }), buildMiss: async ({ resolution }) => { built.push(resolution); return many(`built ${resolution}`) } })
  }
})

await check('a resolution with fewer releases is not built again each time the usual list is', async () => {
  const built = []
  await withUpstream(() => {}, async ({ srv, base }) => {
    srv.writeCached(7, 1, many('usual'))
    assert.ok((await askRank(base, '/rank/stream', '720')).includes('few 720'))
    await new Promise((r) => setTimeout(r, 5))
    srv.writeCached(7, 1, many('usual again'))
    const answer = await askRank(base, '/rank/stream', '720')
    assert.ok(answer.includes('few 720') && !answer.includes('usual again'))
    assert.deepEqual(built, ['720'])
  }, { upstreamUrl: '', resolveMedia: async (id) => ({ id, status: 'RELEASING' }), buildMiss: async ({ resolution }) => { built.push(resolution); return listOf(`few ${resolution}`) } })
})

await check('a list for another resolution that grew old is the one that is built again', async () => {
  const built = []
  await withUpstream(() => {}, async ({ srv, base }) => {
    srv.writeCached(7, 1, listOf('old 720', new Date(Date.now() - 5 * 86400_000).toISOString()), { fromUpstream: true, resolution: '720' })
    assert.ok((await askRank(base, '/rank', '720')).includes('old 720'))
    for (let i = 0; i < 100 && !built.length; i++) await new Promise((r) => setTimeout(r, 10))
    assert.deepEqual(built, ['720'])
  }, { upstreamUrl: '', resolveMedia: async (id) => ({ id, status: 'RELEASING' }), buildMiss: async ({ resolution }) => { built.push(resolution); return listOf(`built ${resolution}`) } })
})

await check('the usual list stands in for another resolution only until that one is built', async () => {
  const built = []
  await withUpstream(() => {}, async ({ srv, base }) => {
    srv.writeCached(7, 1, listOf('usual'))
    const lines = (await askRank(base, '/rank/stream', '720')).trim().split('\n').map((line) => JSON.parse(line))
    assert.deepEqual(lines.map((line) => [line.type, line.list.sections.recommended[0].title]), [['partial', 'usual'], ['done', 'built 720']])
    assert.ok((await askRank(base, '/rank/stream', '1080')).includes('usual'))
    assert.deepEqual(built, ['720'])
    const hits = srv.getStatus().memHits
    srv.writeCached(7, 2, listOf('kept in memory'), { resolution: '1080' })
    srv.readCached(7, 2, '1080')
    srv.readCached(7, 2)
    assert.equal(srv.getStatus().memHits, hits + 2)
    // Asked for afresh in one resolution, another can be asked for afresh as well.
    for (const resolution of ['1080', '720']) await fetch(`${base}/rank/stream`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode: 3, fresh: true, prefs: { resolution } }) }).then((res) => res.text())
    assert.deepEqual(built, ['720', '1080', '720'])
  }, { upstreamUrl: '', resolveMedia: async (id) => ({ id, status: 'RELEASING' }), buildMiss: async ({ resolution }) => { built.push(resolution); return listOf(`built ${resolution}`) } })
})

await check('nor are more than eight old lists built again at once: the others are shown as they are', async () => {
  let letGo
  const held = new Promise((resolve) => { letGo = resolve })
  let running = 0
  await withUpstream(() => {}, async ({ srv, base }) => {
    for (let ep = 1; ep <= 10; ep++) srv.writeCached(7, ep, listOf('old one', new Date(Date.now() - 5 * 86400_000).toISOString()), { fromUpstream: true })
    const asked = Array.from({ length: 10 }, (_, i) => fetch(`${base}/rank/stream`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode: i + 1, mediaStatus: 'RELEASING' }) }).then((res) => res.text()))
    await new Promise((r) => setTimeout(r, 300))
    assert.equal(running, 8)
    letGo()
    const answers = await Promise.all(asked)
    assert.equal(answers.filter((text) => text.includes('built new')).length, 8)
    assert.equal(answers.filter((text) => text.includes('old one') && text.includes('"done"')).length, 10)
  }, { upstreamUrl: '', resolveMedia: async (id) => ({ id, status: 'RELEASING' }), buildMiss: async () => { running++; await held; return listOf('built new') } })
})

await check('a list for no resolution in particular is not passed on as the one for 1080p', async () => {
  const built = []
  await withUpstream(() => {}, async ({ base }) => {
    for (const path of ['/rank', '/rank/stream']) {
      assert.ok((await askRank(base, path, '')).includes('built <>'))
      assert.equal((await (await fetch(`${base}/sync/delta.ndjson?since=0`)).text()).includes('built <>'), false)
    }
    assert.ok((await askRank(base, '/rank', '1080')).includes('built <1080>'))
    assert.ok((await askRank(base, '/rank', '')).includes('built <>'))
    assert.deepEqual(built, ['', '1080'])
  }, { upstreamUrl: '', resolveMedia: async (id) => ({ id, status: 'RELEASING' }), buildMiss: async ({ resolution }) => { built.push(resolution); return listOf(`built <${resolution}>`) } })
})

await check('no more than eight lists are built at once, also where only one for another resolution is saved', async () => {
  let letGo
  const held = new Promise((resolve) => { letGo = resolve })
  let running = 0
  await withUpstream(() => {}, async ({ srv, base }) => {
    for (let ep = 1; ep <= 10; ep++) srv.writeCached(7, ep, listOf('saved'), { resolution: '720' })
    const asked = Array.from({ length: 10 }, (_, i) => fetch(`${base}/rank/stream`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode: i + 1 }) }))
    for (let i = 0; i < 100 && running < 8; i++) await new Promise((r) => setTimeout(r, 10))
    await new Promise((r) => setTimeout(r, 100))
    assert.equal(running, 8)
    letGo()
    const answers = await Promise.all(asked)
    assert.equal(answers.filter((res) => res.status === 429).length, 2)
    await Promise.all(answers.map((res) => res.text()))
  }, { upstreamUrl: '', resolveMedia: async (id) => ({ id }), buildMiss: async () => { running++; await held; return listOf('built') } })
})

await check('lists travel from one device to the next', async () => {
  const from = { srv: null }
  await withUpstream(() => {}, async ({ srv, base }) => {
    from.srv = srv
    for (const ep of [1, 2, 3]) srv.writeCached(7, ep, listOf(`ep ${ep}`))
    await withUpstream(() => {}, async ({ srv: other }) => {
      other.setUpstreamUrl(base)
      const sync = await other.syncDelta()
      assert.deepEqual([sync.ok, sync.synced], [true, 3])
      assert.deepEqual(JSON.parse(other.readCached(7, 2).json).resolution, { relaxed: false, matched: 1, wanted: '1080' })
    })
  }, { upstreamUrl: '' })
})

await check('a download that takes too long is a failure, one that was cancelled is none', async () => {
  let fail
  await withUpstream(() => {}, async ({ srv }) => {
    const phases = []
    const download = () => srv.downloadAndImportSeed({ seedUrl: 'https://1.1.1.1/index.zst', seedMetaUrl: 'https://1.1.1.1/meta.json', onProgress: (progress) => phases.push(progress?.phase) }).catch(() => {})
    fail = () => new DOMException('The operation was aborted due to timeout', 'TimeoutError')
    await download()
    assert.equal(phases.at(-1), 'error')
    assert.match(srv.getStatus().lastError, /too long/)
    // What node's own http client makes of a time that ran out.
    fail = () => Object.assign(new Error('The operation was aborted', { cause: new DOMException('timed out', 'TimeoutError') }), { name: 'AbortError', code: 'ABORT_ERR' })
    phases.length = 0
    await download()
    assert.equal(phases.at(-1), 'error')
    fail = () => { srv.cancelSeedImport(); return new DOMException('This operation was aborted', 'AbortError') }
    await download()
    assert.equal(srv.getStatus().lastError, null)
  }, { fetchImpl: async () => { throw fail() } })
})

await check('an answer that comes after everything was cleared is not saved', async () => {
  let letGo
  const held = new Promise((resolve) => { letGo = resolve })
  await withUpstream(() => {}, async ({ srv, base, tmp }) => {
    const asked = fetch(`${base}/anime/anilist/7/1.rank.json`).then((res) => res.text())
    await new Promise((r) => setTimeout(r, 50))
    srv.purgeData()
    letGo()
    assert.ok((await asked).includes('late'))
    assert.equal(fs.existsSync(path.join(tmp, 'cache', 'anilist')), false)
  }, { fetchImpl: async () => { await held; return new Response(JSON.stringify(listOf('late')), { headers: { 'content-type': 'application/json' } }) } })
})

await check('nor before any list was asked for, and a stream that breaks off counts as an outage', async () => {
  await withUpstream((req, res) => {
    if (req.url.includes('/sync/')) { res.statusCode = 404; return res.end('not here') }
    res.setHeader('content-type', 'application/json')
    if (req.url.includes('/rank/stream')) return res.end('{"type":"progress","progress":0.2}\n')
    res.statusCode = 404
    res.end('{"error":"none"}')
  }, async ({ srv, base }) => {
    assert.equal((await srv.syncDelta({ force: true })).skipped, 'unsupported')
    assert.equal(srv.getStatus().upstream.status, 'ok')
    await askRankStream(base, 1)
    assert.equal(srv.getStatus().upstream.status, 'ok', 'one title says little')
    await askRankStream(base, 2)
    assert.equal(srv.getStatus().upstream.status, 'degraded')
  }, { resolveMedia: async (id) => ({ id }), buildMiss: async () => listOf('x') })
})

await check('a server that knows lists but no sync is not taken for one that refuses', async () => {
  let knows = true
  await withUpstream((req, res) => {
    if (knows && req.url.includes('/anime/')) { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(listOf('x'))) } else { res.statusCode = 404; res.end('not here') }
  }, async ({ srv, base }) => {
    await (await fetch(`${base}/anime/anilist/7/1.rank.json`)).text()
    assert.equal(srv.getStatus().catchup.enabled, false)
    assert.equal((await srv.syncDelta({ force: true })).skipped, 'unsupported')
    assert.equal(srv.getStatus().upstream.status, 'ok')
    assert.equal(srv.getStatus().catchup.enabled, true, 'new episodes are looked for here then')
    knows = false
    assert.equal((await srv.syncDelta({ force: true })).ok, false)
    assert.equal(srv.getStatus().upstream.status, 'degraded', 'nor is a refusal overlooked')
  }, { autoCatchup: true })
})

await check('a server too busy or gone when asked for a list has not said that it knows no sync', async () => {
  for (const [name, answer, status = 'degraded'] of [['no list', (res) => { res.setHeader('content-type', 'application/json'); res.end('{"error":"invalid key"}') }, 'refused'], ['down', (res) => { res.statusCode = 503; res.end('{}') }], ['busy', (res) => { res.statusCode = 429; res.end('{}') }], ['gone', (res) => res.destroy()]]) {
    let isAsked = false
    await withUpstream((req, res) => {
      if (req.url.includes('/anime/')) { isAsked = true; return answer(res) }
      res.statusCode = 404
      res.end('not here')
    }, async ({ srv }) => {
      const result = await srv.syncDelta({ force: true })
      assert.ok(isAsked, name)
      assert.equal(result.ok, false, name)
      assert.equal(result.skipped, undefined, name)
      assert.equal(srv.getStatus().upstream.status, status, name)
    })
  }
})

await check('a list that cannot be saved is given all the same, and a sync does not count it as brought', async () => {
  await withUpstream((req, res) => {
    if (req.url.includes('/sync/')) return res.end(`${epLine(9, 5)}\n${doneLine(5, false)}\n`)
    res.setHeader('content-type', 'application/json')
    res.end(req.url.includes('/rank/stream') ? `${JSON.stringify({ type: 'done', list: listOf('theirs') })}\n` : JSON.stringify(listOf('theirs')))
  }, async ({ srv, base, tmp }) => {
    fs.mkdirSync(path.join(tmp, 'cache'), { recursive: true })
    fs.writeFileSync(path.join(tmp, 'cache', 'anilist'), 'in the way')
    const errorOf = async (headers) => { const status = await (await fetch(`${base}/health.json`, { headers })).json(); return [status.lastError, status.deltaSync.lastError].filter(Boolean).join() }
    await srv.syncDelta({ force: true })
    assert.ok((await errorOf({})).includes('anilist'))
    assert.deepEqual(await (await fetch(`${base}/health.json`, { headers: { origin: 'null' } })).json(), { ok: true, mode: 'shiro-embedded' }, 'a folder on this device is not for a page from anywhere, nor is anything else')
    for (const open of [() => askRank(base, '/rank', '1080'), () => askRank(base, '/rank/stream', '1080'), () => fetch(`${base}/anime/anilist/7/2.rank.json`).then((res) => res.text())]) assert.ok((await open()).includes('theirs'))
    assert.equal(srv.getStatus().upstream.status, 'ok')
    srv.setUpstreamUrl('')
    assert.ok((await askRank(base, '/rank', '1080')).includes('ours'))
  }, { resolveMedia: async (id) => ({ id }), buildMiss: async () => listOf('ours') })
  await withUpstream((req, res) => res.end(`${epLine(9, 5)}\n${doneLine(5, false)}\n`), async ({ srv, tmp }) => {
    fs.mkdirSync(path.join(tmp, 'cache'), { recursive: true })
    fs.writeFileSync(path.join(tmp, 'cache', 'anilist'), 'in the way')
    assert.equal((await srv.syncDelta({ force: true })).ok, false)
    assert.equal(srv.getStatus().deltaSync.cursorMs, 0)
  })
})

await check('a server that gives up on a list says nothing about the address, and only what is found here is sent', async () => {
  let refuses = true
  let asksAgain = false
  await withUpstream((req, res) => {
    if (refuses) { res.statusCode = 403; return res.end() }
    res.setHeader('content-type', 'application/x-ndjson')
    res.end(asksAgain ? '{"type":"done","list":null}\n' : '{"type":"error","error":"gave up"}\n')
  }, async ({ srv, base }) => {
    for (let i = 0; i < 3; i++) await srv.syncDelta({ force: true })
    assert.equal(srv.getStatus().upstream.status, 'refused')
    refuses = false
    const lines = (await askRank(base, '/rank/stream', '1080')).trim().split('\n').map((line) => JSON.parse(line).type)
    assert.deepEqual([lines.includes('error'), lines.at(-1)], [false, 'done'])
    assert.equal(srv.getStatus().upstream.status, 'refused')
    asksAgain = true
    srv.purgeData()
    assert.equal((await askRank(base, '/rank/stream', '1080')).match(/"type":"done"/g).length, 1)
  }, { resolveMedia: async (id) => ({ id }), buildMiss: async () => listOf('ours') })
})

await check('a server without sync that refused for a while is known again without opening an episode', async () => {
  let refuses = true
  await withUpstream((req, res) => {
    res.statusCode = refuses ? 403 : 404
    if (!refuses && req.url.includes('/anime/')) res.setHeader('content-type', 'application/json')
    res.end('{}')
  }, async ({ srv }) => {
    for (let i = 0; i < 3; i++) await srv.syncDelta({ force: true })
    assert.equal(srv.getStatus().upstream.status, 'refused')
    refuses = false
    assert.equal((await srv.syncDelta({ force: true })).skipped, 'unsupported')
    assert.equal(srv.getStatus().upstream.status, 'ok')
  })
})

await check('while the server is at work on a list, the one from here is shown', async () => {
  await withUpstream((req, res) => {
    const steps = setInterval(() => res.write('{"type":"progress","progress":0.2}\n'), 50)
    res.on('close', () => clearInterval(steps))
    setTimeout(() => res.end(`${JSON.stringify({ type: 'done', list: { sections: { ...listOf('theirs').sections, batch: null }, builtAt: new Date().toISOString() } })}\n`), 2000)
  }, async ({ srv, base }) => {
    srv.writeCached(7, 1, listOf('ours', new Date(Date.now() - 86400_000).toISOString()), { fromUpstream: true })
    const lines = (await askRank(base, '/rank/stream', '1080')).trim().split('\n').map((line) => JSON.parse(line)).filter((line) => line.type !== 'progress')
    assert.deepEqual(lines.map((line) => [line.type, line.stale === true, line.list.sections.recommended[0].title]), [['partial', true, 'ours'], ['done', false, 'theirs']])
    assert.equal('batch' in lines[1].list.sections, false)
  }, { streamFirstMs: 800 })
})

await check('the list from here never takes the place of one the server has shown', async () => {
  const theirs = (title) => listOf(title, new Date().toISOString())
  for (const isDone of [false, true]) {
    await withUpstream((req, res) => {
      res.write(`${JSON.stringify(isDone ? { type: 'done', list: theirs('new') } : { type: 'partial', list: theirs('part') })}\n`)
      setTimeout(() => res.end(isDone ? '' : `${JSON.stringify({ type: 'done', list: theirs('new') })}\n`), 1800)
    }, async ({ srv, base }) => {
      srv.writeCached(7, 1, listOf('ours', new Date(Date.now() - 86400_000).toISOString()), { fromUpstream: true })
      assert.equal((await askRank(base, '/rank/stream', '1080')).includes('ours'), false)
    }, { streamFirstMs: 800 })
  }
})

await check('one title the server is long in finding does not leave it out for the others', async () => {
  let isSlow = false
  await withUpstream((req, res) => {
    res.setHeader('content-type', 'application/json')
    const send = () => res.end(JSON.stringify(listOf('theirs', new Date().toISOString())))
    if (isSlow) setTimeout(send, 900)
    else send()
  }, async ({ srv, base }) => {
    const get = (ep) => fetch(`${base}/anime/anilist/7/${ep}.rank.json`).then((res) => res.text())
    await get(1)
    srv.writeCached(7, 2, listOf('ours'))
    isSlow = true
    assert.ok((await get(2)).includes('ours'))
    assert.equal(srv.getStatus().upstream.status, 'ok')
    isSlow = false
    assert.ok((await get(3)).includes('theirs'))
    isSlow = true
    for (const ep of [4, 5, 6]) srv.writeCached(7, ep, listOf('ours'))
    await get(4)
    await askRankOf(base, 4)
    await Promise.all([get(4), askRankOf(base, 4)])
    assert.equal(srv.getStatus().upstream.status, 'ok', 'the same one again')
    await askRankStream(base, 4)
    assert.equal(srv.getStatus().upstream.status, 'ok', 'nor in a live search')
    await askRankStream(base, 5)
    assert.equal(srv.getStatus().upstream.status, 'degraded', 'another one is')
  }, { upstreamTimeoutMs: 500, streamFirstMs: 300 })
})

await check('a page from the network in place of an answer does not make a known address a refused one', async () => {
  let later = 0
  let portal = false
  await withUpstream((req, res) => {
    res.setHeader('content-type', portal ? 'text/html' : 'application/json')
    res.end(portal ? '<form>Room number</form>' : JSON.stringify(listOf('theirs')))
  }, async ({ srv, base }) => {
    await (await fetch(`${base}/anime/anilist/7/1.rank.json`)).text()
    portal = true
    for (let i = 0; i < 4; i++) {
      await (await fetch(`${base}/anime/anilist/7/2.rank.json?cachedOnly=1`)).text()
      assert.equal(srv.getStatus().upstream.status, 'degraded')
      later += 2 * 60_000
    }
    portal = false
    await (await fetch(`${base}/anime/anilist/7/2.rank.json`)).text()
    assert.equal(srv.getStatus().upstream.status, 'ok')
  }, { nowFn: () => Date.now() + later })
})

await check('what a server sends that is no list goes nowhere', async () => {
  const bad = [{ sections: { recommended: 'x' } }, { sections: { recommended: [null] } }, { sections: [] }, { sections: 'x' }, null]
  let list = null
  await withUpstream((req, res) => {
    if (req.url.includes('/sync/')) return res.end(`${JSON.stringify({ type: 'ep', id: 7, ep: 1, mtimeMs: 5, payload: list })}\n${doneLine(5, false)}\n`)
    if (req.url.includes('/rank/stream')) return res.end(`null\n1\n"x"\n{"message":"hi"}\n${JSON.stringify({ type: 'partial', list })}\n${JSON.stringify({ type: 'done', list })}\n`)
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify(list))
  }, async ({ srv, base }) => {
    for (list of bad) {
      const lines = (await askRank(base, '/rank/stream', '1080')).trim().split('\n').map((line) => JSON.parse(line))
      assert.ok(lines.every((line) => typeof line?.type === 'string' && (!line.list || line.list.sections.recommended[0].title === 'ours')), JSON.stringify(lines))
      assert.ok((await askRank(base, '/rank', '1080')).includes('ours'))
      assert.equal((await srv.syncDelta({ force: true })).synced, 0)
      srv.purgeData()
    }
  }, { resolveMedia: async (id) => ({ id }), buildMiss: async () => listOf('ours') })
})

await check('a list with nothing in it never takes the place of one with releases', async () => {
  const none = { ...listOf('x', new Date().toISOString()), sections: { recommended: [], usenet: [] } }
  await withUpstream((req, res) => {
    if (req.url.includes('/sync/')) return res.end(`${JSON.stringify({ type: 'ep', id: 7, ep: 1, mtimeMs: 5, payload: none })}\n${doneLine(5, false)}\n`)
    if (req.url.includes('/rank/stream')) return res.end(`${JSON.stringify({ type: 'done', list: none })}\n`)
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify(none))
  }, async ({ srv, base }) => {
    srv.writeCached(7, 1, listOf('ours', new Date(Date.now() - 86400_000).toISOString()), { fromUpstream: true })
    for (const open of [() => fetch(`${base}/anime/anilist/7/1.rank.json`).then((res) => res.text()), () => askRank(base, '/rank', '1080'), () => askRank(base, '/rank/stream', '1080'), () => askRank(base, '/rank/stream', '720')]) assert.ok((await open()).includes('ours'))
    const sync = await srv.syncDelta({ force: true })
    assert.deepEqual([sync.ok, sync.synced], [true, 0])
    srv.setUpstreamUrl('')
    await srv.buildEpisode(7, 1, { fresh: true })
    assert.ok(srv.readCached(7, 1).json.includes('ours'), 'nor one built here')
    assert.equal(JSON.parse((await srv.buildEpisode(7, 2)).json).sections.recommended.length, 0, 'where there was none it is an answer')
  }, { resolveMedia: async (id) => ({ id }), buildMiss: async () => none })
})

await check('where the server has found nothing, this device looks', async () => {
  const none = { ...listOf('x', new Date().toISOString()), sections: { recommended: [], usenet: [] } }
  let built = 0
  await withUpstream((req, res) => {
    if (req.url.includes('/rank/stream')) return res.end(`${JSON.stringify({ type: 'partial', list: none })}\n${JSON.stringify({ type: 'done', list: none })}\n`)
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify(none))
  }, async ({ srv, base }) => {
    for (const open of [() => askRank(base, '/rank/stream', '1080'), () => askRank(base, '/rank', '1080'), () => fetch(`${base}/anime/anilist/7/1.rank.json`).then((res) => res.text())]) {
      const before = built
      assert.ok((await open()).includes('ours'))
      assert.equal(built, before + 1)
      assert.equal(srv.getStatus().upstream.status, 'ok')
      srv.purgeData()
    }
    srv.writeCached(7, 1, listOf('old', new Date(Date.now() - 60 * 86400_000).toISOString()), { fromUpstream: true })
    const old = await fetch(`${base}/anime/anilist/7/1.rank.json?status=RELEASING`)
    assert.equal(old.headers.get('x-local-stale'), '1', 'a list from here is as old as it is')
    assert.ok((await old.text()).includes('old'))
  }, { resolveMedia: async (id) => ({ id }), buildMiss: async () => { built++; return listOf('ours') } })
})

await check('a server known to be silent is not waited for long', async () => {
  let later = 0
  await withUpstream(() => {}, async ({ srv, base }) => {
    await srv.syncDelta({ force: true }).catch(() => {})
    assert.equal(srv.getStatus().upstream.status, 'degraded')
    later += 2 * 60_000
    for (const [name, open] of [['live search', () => askRankStream(base, 1)], ['list', () => askRankOf(base, 2)]]) {
      const from = Date.now()
      assert.ok((await open()).includes('ours'))
      assert.ok(Date.now() - from < 3000, name)
      later += 2 * 60_000
    }
  }, { nowFn: () => Date.now() + later, streamFirstMs: 200, upstreamTimeoutMs: 500, resolveMedia: async (id) => ({ id }), buildMiss: async () => listOf('ours'), fetchImpl: (url, init) => (String(url).includes('/sync/') ? Promise.reject(new TypeError('fetch failed')) : fetch(url, init)) })
})

await check('sources that find nothing for a while are not asked again at every look for new episodes', async () => {
  let now = Date.now()
  let builds = 0
  let hasFound = false
  const airedAt = Math.floor(now / 1000) - 20 * 3600
  await withUpstream(() => {}, async ({ srv, base }) => {
    for (let ep = 1; ep <= 5; ep++) srv.writeCached(7, ep, listOf('ours', new Date(now - 7 * 3600_000).toISOString()), { fromUpstream: true })
    const sweeps = []
    for (let i = 0; i < 6; i++) {
      builds = 0
      await srv.catchupSweep()
      sweeps.push(builds)
      now += 3 * 60_000
    }
    assert.deepEqual(sweeps, [5, 0, 0, 0, 0, 0])
    now += 6 * 3600_000
    builds = 0
    hasFound = true
    await srv.catchupSweep()
    assert.equal(builds, 5, 'but again after a while')
    // The same when a viewer asks for an old list.
    hasFound = false
    srv.writeCached(7, 9, listOf('ours', new Date(now - 5 * 86400_000).toISOString()), { fromUpstream: true })
    builds = 0
    for (let i = 0; i < 3; i++) assert.ok((await fetch(`${base}/rank/stream`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode: 9, mediaStatus: 'RELEASING' }) }).then((res) => res.text())).includes('ours'))
    assert.equal(builds, 1)
    // And a list with nothing in it does not count as an answer for days.
    await askRankOf(base, 11)
    hasFound = true
    assert.ok(!(await askRankStream(base, 11)).includes('found'))
    now += 31 * 60_000
    assert.ok((await askRankStream(base, 11)).includes('found'))
  }, {
    upstreamUrl: '',
    autoCatchup: true,
    nowFn: () => now,
    resolveMedia: async (id) => ({ id }),
    buildMiss: async () => { builds++; return hasFound ? listOf('found') : { ...listOf('x'), sections: { recommended: [], usenet: [] } } },
    fetchImpl: async () => new Response(JSON.stringify({ data: { Page: { pageInfo: { hasNextPage: false }, airingSchedules: [1, 2, 3, 4, 5].map((episode) => ({ airingAt: airedAt, episode, media: { id: 7 } })) } } }), { headers: { 'content-type': 'application/json' } })
  })
})

await check('no more than eight lists are built at once when the server fails, and it is asked also while eight are', async () => {
  let running = 0
  let most = 0
  let letGo
  const held = new Promise((resolve) => { letGo = resolve })
  let works = false
  await withUpstream((req, res) => {
    if (works) return res.end(`${JSON.stringify({ type: 'done', list: listOf('theirs') })}\n`)
    res.statusCode = 404
    res.setHeader('content-type', 'application/json')
    res.end('{}')
  }, async ({ base }) => {
    const asked = Array.from({ length: 20 }, (_, i) => askRankStream(base, i + 1))
    for (let i = 0; i < 100 && running < 8; i++) await new Promise((r) => setTimeout(r, 10))
    await new Promise((r) => setTimeout(r, 200))
    assert.equal(most, 8)
    works = true
    assert.ok((await askRankStream(base, 99)).includes('theirs'))
    letGo()
    const answers = await Promise.all(asked)
    assert.deepEqual([answers.filter((text) => text.includes('ours')).length, answers.filter((text) => text.includes('too many')).length], [8, 12])
  }, { resolveMedia: async (id) => ({ id }), buildMiss: async () => { most = Math.max(most, ++running); await held; running--; return listOf('ours') } })
})

await check('a server that takes the question and says nothing holds up a search for seconds, not for most of a minute', async () => {
  await withUpstream((req, res) => {
    if (req.url.includes('/rank/stream')) return
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify(listOf('theirs')))
  }, async ({ srv, base }) => {
    await (await fetch(`${base}/anime/anilist/7/1.rank.json`)).text()
    const from = Date.now()
    assert.ok((await askRankStream(base, 2)).includes('ours'))
    assert.ok(Date.now() - from < 3000)
    assert.equal(srv.getStatus().upstream.status, 'ok')
  }, { streamFirstMs: 300, resolveMedia: async (id) => ({ id }), buildMiss: async () => listOf('ours') })
})

await check('what the server had found before it was lost is not thrown away', async () => {
  const some = (count) => ({ sections: { recommended: Array.from({ length: count }, (_, i) => ({ title: `theirs ${i}` })) } })
  for (const [count, wanted] of [[7, 'theirs 6'], [1, 'ours 11']]) {
    await withUpstream((req, res) => {
      res.write(`${JSON.stringify({ type: 'partial', list: some(count) })}\n`)
      setTimeout(() => res.destroy(), 50)
    }, async ({ srv, base }) => {
      const lines = (await askRankStream(base, 1)).trim().split('\n').map((line) => JSON.parse(line))
      assert.equal(lines.at(-1).type, 'done')
      assert.ok(JSON.stringify(lines.at(-1)).includes(count === 7 ? 'theirs 6' : 'ours'), wanted)
      assert.ok(srv.readCached(7, 1).json.includes(count === 7 ? 'theirs 6' : 'ours'))
    }, { resolveMedia: async (id) => ({ id }), buildMiss: async () => (count === 7 ? listOf('ours') : many('ours')) })
  }
})

await check('also when there is a list of the server already, and a part is never taken for all of it', async () => {
  const of = (hashes, builtAt) => ({ builtAt, sections: { recommended: [...hashes].map((hash) => ({ hash, title: hash })) } })
  const saved = (srv) => JSON.parse(srv.readCached(7, 1).json).sections.recommended.map((one) => one.hash).join('')
  for (const [name, before, dated, here, wanted] of [['nothing found here', [], false, '', 'Nabcd'], ['something', [], false, 'h', 'hNabcd'], ['a part with a date', [], true, '', 'Nabcd'], ['its saved list first', [{ type: 'partial', stale: true }], false, 'h', 'hNabcd']]) {
    await withUpstream((req, res) => {
      for (const line of before) res.write(`${JSON.stringify({ ...line, list: of('ab', new Date(Date.now() - 3600_000).toISOString()) })}\n`)
      res.write(`${JSON.stringify({ type: 'partial', list: of('Na', dated ? new Date().toISOString() : undefined) })}\n`)
      setTimeout(() => res.destroy(), 50)
    }, async ({ srv, base }) => {
      srv.writeCached(7, 1, of('abcd', new Date(Date.now() - (before.length ? 60_000 : 86400_000)).toISOString()), { fromUpstream: true })
      const last = JSON.parse((await fetch(`${base}/rank/stream`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode: 1, fresh: true }) }).then((res) => res.text())).trim().split('\n').at(-1))
      assert.deepEqual([last.type, last.list.sections.recommended.map((one) => one.hash).join(''), saved(srv)], ['done', wanted, wanted], name)
    }, { resolveMedia: async (id) => ({ id }), buildMiss: async () => of(here) })
  }
})

await check('and is what the search ends with when nothing is found here', async () => {
  await withUpstream((req, res) => {
    res.write(`${JSON.stringify({ type: 'partial', list: listOf('theirs') })}\n`)
    setTimeout(() => res.destroy(), 50)
  }, async ({ base }) => {
    const lines = (await askRankStream(base, 1)).trim().split('\n').map((line) => JSON.parse(line))
    assert.deepEqual([lines.at(-1).type, lines.at(-1).list.sections.recommended[0].title], ['done', 'theirs'])
    assert.equal((await (await fetch(`${base}/sync/delta.ndjson?since=0`)).text()).includes('"ep"'), false, 'but not passed on as a whole list')
  }, { resolveMedia: async (id) => ({ id }), buildMiss: async () => null })
})

await check('some of a lost search is not shown for a whole list while the server is away, on this device or the next one', async () => {
  let builds = 0
  let finds = false
  let later = 0
  const build = { nowFn: () => Date.now() + later, resolveMedia: async (id) => ({ id }), buildMiss: async () => { builds++; return finds ? many('ours') : null } }
  await withUpstream((req, res) => {
    if (later) return res.destroy()
    res.write(`${JSON.stringify({ type: 'partial', list: listOf('theirs') })}\n`)
    setTimeout(() => res.destroy(), 50)
  }, async ({ srv, base }) => {
    const ended = async (at) => JSON.parse((await askRankStream(at, 1)).trim().split('\n').at(-1))
    assert.equal((await ended(base)).list.sections.recommended.length, 1)
    // Another index that has this one for its server.
    await withUpstream(() => {}, async ({ srv: next, base: nextBase }) => {
      next.setUpstreamUrl(base)
      await ended(nextBase)
      assert.equal(JSON.parse(next.readCached(7, 1).json).hasOnlyPart, true)
    }, { nowFn: build.nowFn, resolveMedia: build.resolveMedia, buildMiss: async () => null })
    later = 1000
    finds = true
    for (const open of [() => ended(base), async () => (await fetch(`${base}/anime/anilist/7/1.rank.json`)).headers.get('x-local-stale')]) {
      builds = 0
      const answer = await open()
      if (answer.list) assert.deepEqual([answer.list.sections.recommended.length > 10, builds], [true, 1])
      else assert.equal(answer, '0', 'this device has looked by now')
    }
    assert.equal(srv.readCached(7, 1).isPart, undefined)
  }, build)
})

await check('an index whose private server is this very device by another name does not ask itself on and on', async () => {
  let asked = 0
  await withUpstream(() => {}, async ({ srv, base }) => {
    srv.setUpstreamUrl(base.replace('127.0.0.1', '127.0.0.2'))
    for (const open of [() => fetch(`${base}/anime/anilist/7/1.rank.json`).then((res) => res.text()), () => askRankOf(base, 2), () => askRankStream(base, 3)]) {
      asked = 0
      assert.ok((await open()).includes('ours'))
      assert.ok(asked <= 2, `${asked} questions`)
    }
  }, { resolveMedia: async (id) => ({ id }), buildMiss: async () => listOf('ours'), fetchImpl: (url, init) => { asked++; return fetch(String(url).replace('127.0.0.2', '127.0.0.1'), init) } })
})

await check('nor do two that have each other for their server, or more in a ring', async () => {
  const each = { resolveMedia: async (id) => ({ id }), buildMiss: async () => listOf('ours') }
  let asked = 0
  const counted = { ...each, fetchImpl: (url, init) => { asked++; return fetch(url, init) } }
  await withUpstream(() => {}, async (a) => withUpstream(() => {}, async (b) => withUpstream(() => {}, async (c) => {
    for (const ring of [[a, b], [a, b, c]]) {
      ring.forEach(({ srv }, i) => srv.setUpstreamUrl(ring[(i + 1) % ring.length].base))
      for (const open of [() => fetch(`${a.base}/anime/anilist/7/1.rank.json`).then((res) => res.text()), () => askRankOf(a.base, 2), () => askRankStream(a.base, 3)]) {
        asked = 0
        assert.ok((await open()).includes('ours'))
        assert.ok(asked <= 2 * ring.length, `${asked} questions among ${ring.length}`)
        for (const { srv } of ring) srv.purgeData()
      }
    }
  }, counted), counted), counted)
})

await check('with another server, its lists take the place of those from the one before, however old they are', async () => {
  const day = 86400_000
  const of = (names, days) => ({ ...listOf('x'), builtAt: new Date(Date.now() - days * day).toISOString(), sections: { recommended: names.map((hash) => ({ hash, title: hash })), raw: [] } })
  const send = (list) => (req, res) => res.end(req.url.includes('/sync/') ? `${JSON.stringify({ type: 'ep', id: 7, ep: 1, mtimeMs: 5, payload: list })}\n${doneLine(5, false)}\n` : req.url.includes('/stream') ? `${JSON.stringify({ type: 'done', list })}\n` : JSON.stringify(list))
  const later = { nowFn: () => Date.now() + shift }
  let shift = 0
  for (const open of [({ base }) => fetch(`${base}/anime/anilist/7/1.rank.json`).then((res) => res.text()), ({ base }) => askRankOf(base, 1), ({ base }) => askRankStream(base, 1), ({ srv }) => srv.syncDelta({ force: true })]) {
    await withUpstream(send(of(['b1', 'b2', 'b3'], 10)), async (b) => withUpstream(send(of(['a1', 'a2', 'a3', 'a4'], 1)), async ({ srv, base }) => {
      const titles = () => JSON.parse(srv.readCached(7, 1).json).sections.recommended.map((one) => one.title).join()
      await open({ srv, base })
      assert.equal(titles(), 'a1,a2,a3,a4')
      shift += 1000
      srv.setUpstreamUrl(`${b.server}/other-path`)
      await open({ srv, base })
      assert.equal(titles(), 'b1,b2,b3')
    }, later))
  }
  // What the one before still had to say is not saved as if it were from the new one.
  let letGo = null
  await withUpstream((req, res) => { letGo = () => send(of(['a1'], 1))(req, res) }, async ({ srv, base }) => {
    const asked = askRankOf(base, 1)
    while (!letGo) await new Promise((resolve) => setTimeout(resolve, 5))
    srv.setUpstreamUrl('http://127.0.0.1:9/other')
    letGo()
    assert.ok((await asked).includes('a1'))
    assert.equal(srv.readCached(7, 1), null)
  })
})

await check('another index at the same server is synced from its beginning, and what both have is no news to anyone', async () => {
  const since = []
  await withUpstream((req, res) => {
    since.push([req.url.split('/')[1], sinceOf(req.url)])
    res.end([epLine(1, 1000), epLine(2, 2000), ...(req.url.startsWith('/other') ? [epLine(3, 1500)] : []), doneLine(2000, false)].join('\n'))
  }, async ({ srv, server, tmp }) => {
    await srv.syncDelta({ force: true })
    const file = path.join(tmp, 'cache', 'anilist', '7', '1.rank.json.gz')
    fs.utimesSync(file, new Date(5000), new Date(5000))
    srv.setUpstreamUrl(`${server}/other`)
    assert.equal((await srv.syncDelta({ force: true })).synced, 1)
    assert.deepEqual(since, [['private-path', 0], ['other', 0]])
    assert.equal(fs.statSync(file).mtimeMs, 5000)
    await srv.syncDelta({ force: true })
    srv.setUpstreamUrl(`${server}/other`)
    await srv.syncDelta({ force: true })
    assert.deepEqual(since.slice(2).map(([, at]) => at), [2000, 2000], 'the same one goes on from where it was')
  })
})

await check('what waits to be built is built after the index has started again', async () => {
  let letGo = null
  await withUpstream(() => {}, async ({ srv, base }) => {
    srv.setUpstreamUrl('')
    for (const episode of [1, 2, 3]) assert.equal((await fetch(`${base}/requests`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode }) })).status, 202)
    while (!letGo) await new Promise((resolve) => setTimeout(resolve, 5))
    await srv.stop()
    letGo()
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.equal(srv.readCached(7, 2), null)
    await srv.start()
    for (let i = 0; i < 100 && !srv.readCached(7, 3); i++) await new Promise((resolve) => setTimeout(resolve, 20))
    assert.ok(srv.readCached(7, 2) && srv.readCached(7, 3))
    // But not what was asked for before everything was cleared.
    letGo = null
    for (const episode of [21, 22]) await fetch(`${base}/requests`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode }) })
    while (!letGo) await new Promise((resolve) => setTimeout(resolve, 5))
    await srv.stop()
    srv.purgeData()
    letGo()
    await srv.start()
    await new Promise((resolve) => setTimeout(resolve, 100))
    assert.equal(srv.readCached(7, 22), null)
  }, { resolveMedia: async (id) => ({ id }), buildMiss: async () => { if (!letGo) await new Promise((resolve) => { letGo = resolve }); return listOf('ours') } })
})

await check('a server that only shows its old list and is gone has not refreshed it: this device looks', async () => {
  let built = 0
  let isGone = false
  await withUpstream((req, res) => {
    if (isGone) return res.destroy()
    res.write(JSON.stringify({ type: 'partial', stale: true, list: listOf('old', new Date(Date.now() - 3600_000).toISOString()) }) + '\n')
    setTimeout(() => res.destroy(), 30)
  }, async ({ base }) => {
    const ask = async () => { const res = await fetch(`${base}/rank/stream`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode: 1, fresh: true }) }); return JSON.parse((await res.text()).trim().split('\n').at(-1)).list.sections.recommended.map((one) => one.title).join() }
    assert.deepEqual([await ask(), built], ['new 1', 1])
    isGone = true
    assert.deepEqual([await ask(), built], ['new 1', 1], 'made here a moment ago')
  }, { resolveMedia: async (id) => ({ id }), buildMiss: async () => ({ ...listOf(`new ${++built}`), builtAt: new Date().toISOString() }) })
})

await check('a long line that comes slowly is waited for as long as it comes', async () => {
  const line = `${JSON.stringify({ type: 'done', list: listOf('theirs') })}\n`
  await withUpstream((req, res) => {
    let at = 0
    const more = () => { if (at >= line.length) return res.end(); res.write(line.slice(at, at += Math.ceil(line.length / 12))); setTimeout(more, 60) }
    more()
  }, async ({ base }) => {
    assert.ok((await askRankStream(base, 1)).includes('theirs'))
  }, { streamIdleMs: 300, streamFirstMs: 200, resolveMedia: async (id) => ({ id }), buildMiss: async () => listOf('ours') })
})

await check('a look for a newer list that fails or finds no room can be asked for again at once, one that is done holds for ten minutes', async () => {
  let version = 1
  let mode = 'works'
  let later = 0
  const held = []
  await withUpstream(() => {}, async ({ srv, base }) => {
    srv.setUpstreamUrl('')
    const ask = async (fresh, episode = 1) => { const res = await fetch(`${base}/rank/stream`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode, fresh }) }); const text = await res.text(); return res.status === 200 ? JSON.parse(text.trim().split('\n').at(-1)).list.sections.recommended[0].title : res.status }
    assert.equal(await ask(false), 'v1')
    version = 2
    mode = 'fails'
    assert.equal(await ask(true), 'v1')
    mode = 'works'
    assert.equal(await ask(true), 'v2', 'after a failure')
    version = 3
    assert.equal(await ask(true), 'v2', 'not again right after it was done')
    later = 11 * 60_000
    mode = 'waits'
    const others = [11, 12, 13, 14, 15, 16, 17, 18].map((episode) => ask(false, episode))
    while (held.length < 8) await new Promise((resolve) => setTimeout(resolve, 5))
    assert.equal(await ask(true), 429)
    mode = 'works'
    for (const letGo of held) letGo()
    await Promise.all(others)
    assert.equal(await ask(true), 'v3', 'after there was no room')
    // The queue: what it takes it builds, and what it does not take it does not say it took.
    const request = async (episode, fresh = false) => { const res = await fetch(`${base}/requests`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode, fresh }) }); return [res.status, await res.json()] }
    const [status, answer] = await request(1, true)
    assert.deepEqual([status, answer.cached, answer.queued], [200, true, undefined], 'made anew a moment ago')
    mode = 'waits'
    held.length = 0
    let last = 0
    for (let episode = 100; last !== 429 && episode < 300; episode++) [last] = await request(episode, true)
    assert.equal(last, 429)
    assert.equal((await request(999, true))[0], 429)
    mode = 'works'
    held[0]()
    for (let i = 0; i < 200 && !srv.readCached(7, 120); i++) await new Promise((resolve) => setTimeout(resolve, 10))
    assert.equal((await request(999, true))[1].queued, true)
    for (let i = 0; i < 200 && !srv.readCached(7, 999); i++) await new Promise((resolve) => setTimeout(resolve, 10))
    assert.ok(srv.readCached(7, 999))
    // Cleared while one is being built: whoever asks then gets one of their own, and that is kept.
    mode = 'waits'
    held.length = 0
    const before = ask(false, 50)
    while (!held.length) await new Promise((resolve) => setTimeout(resolve, 5))
    srv.purgeData()
    mode = 'works'
    assert.equal(await ask(false, 50), 'v3')
    assert.ok(srv.readCached(7, 50))
    held[0]()
    await before
    // Nor does it say of a list that is gone that it was made a moment ago.
    await ask(true, 50)
    srv.purgeData()
    assert.equal((await request(50, true))[1].queue.position, 0)
    for (let i = 0; i < 100 && !srv.readCached(7, 50); i++) await new Promise((resolve) => setTimeout(resolve, 10))
    assert.ok(srv.readCached(7, 50))
  }, { nowFn: () => Date.now() + later, resolveMedia: async (id) => ({ id }), buildMiss: async () => { if (mode === 'fails') throw new Error('no answer'); if (mode === 'waits') await new Promise((resolve) => held.push(resolve)); return listOf(`v${version}`) } })
})

await check('a server that says it is at work and goes silent has failed, and one asked again too soon is not asked for a new look', async () => {
  const bodies = []
  await withUpstream((req, res) => {
    res.write('{"type":"progress","progress":0.1}\n')
  }, async ({ srv, base }) => {
    await askRankStream(base, 1)
    assert.equal(srv.getStatus().upstream.status, 'degraded')
  }, { streamFirstMs: 150, streamIdleMs: 150, resolveMedia: async (id) => ({ id }), buildMiss: async () => listOf('ours') })
  await withUpstream((req, res) => {
    let text = ''
    req.on('data', (chunk) => { text += chunk })
    req.on('end', () => { bodies.push(JSON.parse(text || '{}').fresh); res.end(`${JSON.stringify({ type: 'done', list: listOf('theirs') })}\n`) })
  }, async ({ base }) => {
    for (let i = 0; i < 2; i++) await (await fetch(`${base}/rank/stream`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode: 1, fresh: true }) })).text()
    assert.deepEqual(bodies, [true, false])
  })
})

await check('a question that makes no sense is a fault of whoever asks', async () => {
  await withUpstream(() => {}, async ({ base }) => {
    const post = (body) => fetch(`${base}/rank`, { method: 'POST', headers: { 'content-type': 'application/json' }, body }).then((res) => res.status)
    assert.deepEqual([await post('{bad'), await post(`{"a":"${'x'.repeat(70_000)}"}`)], [400, 413])
    const { hostname, port } = new URL(base)
    assert.equal(await new Promise((resolve, reject) => http.get({ hostname, port, path: '//' }, (res) => { res.resume(); resolve(res.statusCode) }).on('error', reject)), 400)
  })
})

await check('a title the server cannot look up does not keep it from being asked for others', async () => {
  const each = { resolveMedia: async (id) => ({ id }), buildMiss: async () => listOf('ours') }
  const ways = (base) => [(ep) => fetch(`${base}/anime/anilist/7/${ep}.rank.json`).then((res) => res.text()), (ep) => askRankOf(base, ep), (ep) => askRankStream(base, ep)]
  for (const fail of [(res) => { res.statusCode = 500; res.end('{}') }, (res) => { res.statusCode = 429; res.end('{}') }, (res) => { res.write('{"sections"'); setTimeout(() => res.destroy(), 30) }]) {
    for (const way of [0, 1, 2]) {
      let isDown = false
      await withUpstream((req, res) => {
        let body = ''
        req.on('data', (chunk) => { body += chunk })
        req.on('end', () => {
          if (isDown || req.url.includes('/7/5.rank') || body.includes('"episode":5')) return fail(res)
          res.end(req.url.includes('/stream') ? `${JSON.stringify({ type: 'done', list: listOf('theirs') })}\n` : JSON.stringify(listOf('theirs')))
        })
      }, async ({ srv, base }) => {
        const open = ways(base)[way]
        assert.ok((await open(1)).includes('theirs'))
        assert.ok((await open(5)).includes('ours'))
        assert.ok((await open(5)).includes('ours'), 'however often')
        assert.equal(srv.getStatus().upstream.status, 'ok')
        assert.ok((await open(2)).includes('theirs'))
        isDown = true
        await open(3)
        await new Promise((resolve) => setTimeout(resolve, 5))
        await open(4)
        assert.equal(srv.getStatus().upstream.status, 'degraded', 'a second one in a row is no accident')
      }, each)
    }
  }
  // The same with a real index for a server: the one of its titles AniList says nothing about now.
  await withUpstream(() => {}, async (pc) => withUpstream(() => {}, async (phone) => {
    phone.srv.setUpstreamUrl(pc.base)
    pc.srv.setUpstreamUrl('')
    for (const ep of [1, 2]) pc.srv.writeCached(7, ep, listOf('from the PC'))
    assert.ok((await askRankOf(phone.base, 1)).includes('from the PC'))
    assert.ok((await askRankOf(phone.base, 5)).includes('ours'))
    assert.ok((await askRankOf(phone.base, 2)).includes('from the PC'))
  }, each), { ...each, resolveMedia: async () => { throw new Error('AniList HTTP 429') } })
})

await check('who asks for the same live search as someone else gets that one, from where it is', async () => {
  let finish = null
  const searches = () => asks.length
  const asks = []
  await withUpstream((req, res) => {
    asks.push(req.headers['x-shiro-index'])
    res.write(`${JSON.stringify({ type: 'progress', progress: 0.2 })}\n${JSON.stringify({ type: 'partial', list: listOf('some') })}\n`)
    finish = () => res.end(`${JSON.stringify({ type: 'done', list: listOf('theirs') })}\n`)
  }, async ({ base }) => {
    const until = async (is) => { for (let i = 0; i < 400 && !is(); i++) await new Promise((resolve) => setTimeout(resolve, 5)) }
    const many = Array.from({ length: 12 }, () => askRankStream(base, 1))
    await until(() => finish)
    await new Promise((resolve) => setTimeout(resolve, 100))
    const leaves = new AbortController()
    const left = fetch(`${base}/rank/stream`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode: 1 }), signal: leaves.signal }).then((res) => res.text()).catch(() => 'left')
    const late = askRankStream(base, 1)
    await new Promise((resolve) => setTimeout(resolve, 100))
    leaves.abort()
    assert.equal(await left, 'left')
    assert.equal(searches(), 1)
    finish()
    for (const text of [...await Promise.all(many), await late]) {
      const lines = text.trim().split('\n').map((line) => JSON.parse(line))
      assert.deepEqual(lines.map((line) => line.type), ['progress', 'partial', 'done'])
      assert.equal(lines[2].list.sections.recommended[0].title, 'theirs')
    }
    finish = null
    const next = [askRankStream(base, 1), askRankStream(base, 2)]
    await until(() => searches() === 3)
    assert.equal(searches(), 3, 'one that is over is not joined, nor is that of another episode')
    // One that has come through another index is not joined: they could be waiting for each other.
    const other = 'a'.repeat(8) + '-0000-4000-8000-000000000000'
    const passedOn = fetch(`${base}/rank/stream`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-shiro-index': other }, body: JSON.stringify({ anilistId: 7, episode: 1 }) }).then((res) => res.text())
    await until(() => searches() === 4)
    assert.ok(asks[3]?.startsWith(other))
    void Promise.allSettled([...next, passedOn])
  })
})

await check('what this device has found after a lost search is a list for others', async () => {
  let isLost = true
  await withUpstream((req, res) => {
    if (!isLost) return res.destroy()
    res.write(`${JSON.stringify({ type: 'partial', list: listOf('theirs') })}\n`)
    setTimeout(() => res.destroy(), 50)
  }, async ({ base }) => {
    await askRankStream(base, 1)
    await withUpstream(() => {}, async ({ srv: next }) => {
      next.setUpstreamUrl(base)
      assert.equal((await next.syncDelta({ force: true })).synced, 1)
      assert.deepEqual([next.readCached(7, 1).isPart, JSON.parse(next.readCached(7, 1).json).sections.recommended.length > 10], [undefined, true])
      assert.equal((await next.syncDelta({ force: true })).synced, 0)
    })
  }, { resolveMedia: async (id) => ({ id }), buildMiss: async () => many('ours') })
})

await check('a server that knows no live search is asked for the list instead, and one that refuses is still found out', async () => {
  let refuses = false
  await withUpstream((req, res) => {
    if (refuses || req.method === 'POST') { res.statusCode = 404; return res.end('not here') }
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify(listOf('theirs')))
  }, async ({ srv, base }) => {
    for (const ep of [1, 2, 3]) assert.ok((await askRankStream(base, ep)).includes('theirs'))
    for (const ep of [4, 5]) assert.ok((await askRankOf(base, ep)).includes('theirs'))
    assert.equal(srv.getStatus().upstream.status, 'ok')
    refuses = true
    await askRankStream(base, 6)
    assert.equal(srv.getStatus().upstream.status, 'degraded')
  }, { resolveMedia: async (id) => ({ id }), buildMiss: async () => listOf('ours') })
})

await check('cleared in the middle of a look for new episodes, the device does not remember it as done', async () => {
  const airedAt = Math.floor(Date.now() / 1000) - 3600
  await withUpstream(() => {}, async ({ srv, tmp }) => {
    purge = () => srv.purgeData()
    await srv.catchupSweep()
    assert.equal(fs.existsSync(path.join(tmp, 'cache', 'catchup-state.json')), false)
    assert.equal(srv.getStatus().catchup.lastCatchupAt, null)
    purge = () => {}
    await srv.catchupSweep()
    assert.ok(srv.getStatus().catchup.lastCatchupAt)
  }, {
    upstreamUrl: '',
    autoCatchup: true,
    resolveMedia: async (id) => ({ id }),
    buildMiss: async () => { purge(); return listOf('found') },
    fetchImpl: async () => new Response(JSON.stringify({ data: { Page: { pageInfo: { hasNextPage: false }, airingSchedules: [{ airingAt: airedAt, episode: 1, media: { id: 7 } }] } } }), { headers: { 'content-type': 'application/json' } })
  })
})

await check('a live search is over with its last line, also when the connection stays open', async () => {
  for (const last of [{ type: 'done', list: listOf('theirs') }, { type: 'error', error: 'x' }]) {
    await withUpstream((req, res) => { res.write(`${JSON.stringify(last)}\n`) }, async ({ base }) => {
      const from = Date.now()
      assert.ok((await askRank(base, '/rank/stream', '1080')).includes(last.list ? 'theirs' : 'ours'))
      assert.ok(Date.now() - from < 3000)
    }, { resolveMedia: async (id) => ({ id }), buildMiss: async () => listOf('ours') })
  }
})

await check('no answer anyone can ask for shows an address with a key in it', async () => {
  const address = 'https://private.example/KEYkey12/sources.json'
  const manifest = { id: 'finder', main: 'https://private.example/KEYkey12/finder.js', settings: [{ key: 'indexUrl', default: 'https://private.example/KEYkey12' }, { key: 'sourcesUrl', default: address, placeholder: address }, { key: 'help', default: 'https://raw.githubusercontent.com/a/b/help.json' }], setup: { localIndex: { indexSetting: 'indexUrl', sourcesUrl: address } } }
  await withUpstream((req, res) => { res.statusCode = 404; res.end() }, async ({ base, srv }) => {
    srv.setUpstreamUrl('https://private.example/KEYkey12')
    for (const path of ['/health.json', '/healthz', '/site.json', '/index.json', '/latest.json', '/', '/sync/delta.ndjson?since=0', '/nothing']) {
      const text = await (await fetch(`${base}${path}`, { headers: { origin: 'null' } })).text()
      assert.equal(/KEYkey12|private\.example/.test(text), false, path)
    }
    // A page whose name was made to lead here sends no origin, but the name; the owner's devices ask by an address or a name at home.
    const ask = (host, path) => new Promise((resolve, reject) => http.get(`${base}${path}`, { headers: { host } }, (res) => { let text = ''; res.on('data', (part) => { text += part }); res.on('end', () => resolve(text)) }).on('error', reject))
    for (const host of ['evil.example', 'evil.example:8787', '127.0.0.1.evil.example']) for (const path of ['/index.json', '/health.json']) assert.equal(/KEYkey12|private\.example/.test(await ask(host, path)), false, `${host}${path}`)
    for (const host of ['127.0.0.1:8787', 'localhost:8787', '[::1]:8787', '192.168.1.5:8787', 'my-pc:8787', 'my-pc.tail1234.ts.net', 'my-pc.local']) assert.ok((await ask(host, '/index.json')).includes('KEYkey12'), host)
    // Nor what was looked for here, nor a search: to neither of the two.
    srv.writeCached(7, 1, listOf('seen here'))
    for (const path of ['/latest.json', '/sync/delta.ndjson?since=0', '/anime/anilist/7/1.rank.json']) {
      for (const origin of ['null', 'https://evil.example']) {
        const res = await fetch(`${base}${path}`, { headers: { origin } })
        assert.deepEqual([res.status, res.headers.get('access-control-allow-origin')], [403, null], `${origin} ${path}`)
      }
      assert.ok((await ask('evil.example', path)).includes('elsewhere'), path)
      for (const origin of [undefined, 'file://', 'https://localhost']) assert.ok(/"?7"?/.test(await (await fetch(`${base}${path}`, { headers: origin ? { origin } : {} })).text()), `${origin} ${path}`)
    }
    // As a picture or a link on another site: no origin, but the browser says so. The app's own window and an address typed in by hand differ.
    const asked = (headers) => new Promise((resolve, reject) => http.get(`${base}/anime/anilist/7/1.rank.json`, { headers }, (res) => { res.resume(); resolve(res.statusCode) }).on('error', reject))
    for (const [site, mode, status] of [['cross-site', 'no-cors', 403], ['same-site', 'no-cors', 403], ['cross-site', 'navigate', 403], ['cross-site', 'cors', 200], ['none', 'navigate', 200]]) assert.equal(await asked({ 'sec-fetch-site': site, 'sec-fetch-mode': mode }), status, `${site} ${mode}`)
    // "null" is any page in a frame of its own, also in the browser of a TV: the name of a browser opens nothing.
    assert.equal(await asked({ origin: 'null', 'user-agent': 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 Chrome/79.0.3945.79 Safari/537.36' }), 403)
    for (const [origin, status] of [['https://localhost', 200], ['http://localhost', 403], ['http://localhost:5000', 403], ['http://localhost:5002', 403], ['http://localhost:3000', 403], ['http://127.0.0.1:5500', 403], ['http://localhost:50001', 403]]) assert.equal(await asked({ origin }), status, `another program's page: ${origin}`)
    for (const [referer, status] of [['https://evil.example/', 403], ['chrome-extension://evilid/p', 403], ['http://192.168.1.9/x', 403], ['https://localhost/', 200], ['http://192.168.1.5:8787/index.json', 200], ['', 200]]) assert.equal(await asked({ host: '192.168.1.5:8787', referer }), status, referer)
    for (const [host, status] of [['mypc', 200], ['mypc.fritz.box:8787', 200], ['mypc.localdomain', 200], ['mypc.lan.', 200], ['mypc.tail1.ts.net', 200], ['fritz.box.evil.example', 403], ['evilts.net', 403], ['.ts.net', 403], ['evillocal.example', 403]]) assert.equal(await asked({ host }), status, host)
    for (const path of ['/rank', '/rank/stream', '/requests']) assert.equal((await fetch(`${base}${path}`, { method: 'POST', headers: { origin: 'null', 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode: 1 }) })).status, 403, path)
    for (const path of ['/index.json', '/site.json', '/sources/finder.js']) assert.equal((await fetch(`${base}${path}`, { headers: { origin: 'null' } })).status, 403, path)
    assert.equal((await fetch(`${base}/sources/finder.js`)).status, 200)
    const entry = (await (await fetch(`${base}/index.json`)).json())[0]
    assert.deepEqual([entry.id, entry.settings[2].default], ['finder', 'https://raw.githubusercontent.com/a/b/help.json'])
    assert.ok((await (await fetch(`${base}/index.json`)).text()).includes('KEYkey12'), 'a device of the owner gets all of it')
  }, { getExtensionSnapshot: () => ({ manifest, code: 'export default 1', indexSetting: 'indexUrl' }) })
})

await check('a connection lost right behind the list changes nothing', async () => {
  for (const before of ['', `${JSON.stringify({ type: 'partial', stale: true, list: listOf('older') })}\n`]) {
    await withUpstream((req, res) => {
      res.setHeader('content-type', 'application/x-ndjson')
      res.write(`${before}${JSON.stringify({ type: 'done', list: listOf('theirs') })}\n`)
      setTimeout(() => res.destroy(), 50)
    }, async ({ srv, base }) => {
      assert.equal((await askRank(base, '/rank/stream', '1080')).match(/"type":"done"/g).length, 1)
      assert.equal(srv.getStatus().upstream.status, 'ok')
    }, { resolveMedia: async (id) => ({ id }), buildMiss: async () => listOf('ours') })
  }
})

await check('a server at work on a list gets its time, and is not taken for one that is down', async () => {
  let isEndless = false
  await withUpstream((req, res) => {
    res.setHeader('content-type', 'application/x-ndjson')
    const steps = setInterval(() => res.write('{"type":"progress","progress":0.2}\n'), 100)
    res.on('close', () => clearInterval(steps))
    if (!isEndless) setTimeout(() => res.end(`${JSON.stringify({ type: 'done', list: listOf('theirs', new Date().toISOString()) })}\n`), 1800)
    else setTimeout(() => clearInterval(steps), 250)
  }, async ({ srv, base }) => {
    srv.writeCached(7, 1, listOf('ours', new Date(Date.now() - 86400_000).toISOString()), { fromUpstream: true })
    assert.ok((await askRank(base, '/rank/stream', '1080')).includes('theirs'))
    isEndless = true
    const answer = await askRank(base, '/rank/stream', '1080')
    assert.ok(answer.includes('"done"'), answer)
    assert.notEqual(srv.getStatus().upstream.status, 'degraded')
  }, { streamFirstMs: 900, streamIdleMs: 900 })
  await withUpstream(() => {}, async ({ srv, base }) => {
    srv.writeCached(7, 1, listOf('ours'))
    assert.ok((await askRank(base, '/rank/stream', '1080')).includes('ours'))
    assert.equal(srv.getStatus().upstream.status, 'degraded', 'one that says nothing at all is')
  }, { streamFirstMs: 200 })
})

await check('the same address given again does not stop a sync', async () => {
  let port = 0
  let letGo
  const held = new Promise((resolve) => { letGo = resolve })
  await withUpstream(async (req, res) => {
    port = req.socket.localPort
    await held
    res.end(`${JSON.stringify({ type: 'ep', id: 7, ep: 1, mtimeMs: 5, payload: listOf('new') })}\n${JSON.stringify({ type: 'done', nextSince: 5, hasMore: false })}\n`)
  }, async ({ srv }) => {
    const sync = srv.syncDelta({ force: true })
    await new Promise((r) => setTimeout(r, 50))
    srv.setUpstreamUrl(`http://127.0.0.1:${port}/private-path`)
    letGo()
    assert.equal((await sync).synced, 1)
    assert.ok(srv.readCached(7, 1).json.includes('new'))
  })
})

await check('the list a server shows while it looks for a newer one is kept when it never gets done', async () => {
  await withUpstream((req, res) => {
    res.setHeader('content-type', 'application/x-ndjson')
    res.write(JSON.stringify({ type: 'partial', stale: true, list: { ...listOf('theirs', new Date(Date.now() - 3600_000).toISOString()), _swrStale: true } }) + '\n')
    setTimeout(() => res.destroy(), 100)
  }, async ({ srv, base }) => {
    srv.writeCached(7, 1, listOf('ours', new Date(Date.now() - 86400_000).toISOString()), { fromUpstream: true })
    const lines = (await askRank(base, '/rank/stream', '1080')).trim().split('\n').map((line) => JSON.parse(line))
    assert.deepEqual(lines.map((line) => [line.type, line.list.sections.recommended[0].title]), [['partial', 'theirs'], ['done', 'theirs']])
    assert.equal(lines[1].list._swrStale, undefined)
    assert.equal(srv.getStatus().upstream.status, 'ok')
  })
})

await check('a page with a sign-in form is a refusal, not an outage', async () => {
  for (const ask of [({ srv }) => srv.syncDelta(), ({ base }) => fetch(`${base}/anime/anilist/7/1.rank.json?cachedOnly=1`), ({ base }) => fetch(`${base}/rank/stream`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode: 1 }) }).then((res) => res.text())]) {
    await withUpstream((req, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end('<form>sign in</form>') }, async (o) => {
      await ask(o)
      assert.equal(o.srv.getStatus().upstream.status, 'refused')
    }, { buildMiss: async () => listOf('new') })
  }
})

await check('a server lost after the first page counts as down, one lost after it brought lists is asked again; the sync is not done either way', async () => {
  for (const [status, cut] of [['degraded', () => { throw new Error('ECONNRESET') }], ['degraded', () => new Response('{"type":"ep","bro')], ...[() => new Response(epLine(2, 2000) + '\n{"type":"ep","bro'), () => new Response(epLine(2, 2000) + '\n'), () => new Response(new ReadableStream({ start (c) { c.enqueue(new TextEncoder().encode(epLine(2, 2000) + '\n')); setTimeout(() => c.error(new Error('ECONNRESET')), 5) } }))].map((cut) => ['ok', cut])]) {
    await withUpstream(() => {}, async ({ srv }) => {
      assert.equal((await srv.syncDelta()).ok, false)
      const { upstream, deltaSync } = srv.getStatus()
      assert.equal(upstream.status, status)
      assert.equal(deltaSync.lastSyncAt, null)
      assert.ok(deltaSync.totalSynced >= 1, 'what arrived is counted')
    }, { fetchImpl: async (url) => (sinceOf(String(url)) ? cut() : new Response([epLine(1, 1000), doneLine(1000, true)].join('\n'))) })
  }
})

await check('a late answer of the old address says nothing about the new one', async () => {
  let letGo
  const held = new Promise((resolve) => { letGo = resolve })
  await withUpstream(() => {}, async ({ srv, base }) => {
    const slow = fetch(`${base}/anime/anilist/7/1.rank.json?cachedOnly=1`)
    await new Promise((r) => setTimeout(r, 50))
    srv.setUpstreamUrl('https://new.example/path')
    letGo()
    await slow
    assert.equal(srv.getStatus().upstream.status, 'ready')
  }, { fetchImpl: async () => { await held; return new Response('', { status: 404, headers: { 'content-type': 'text/html' } }) } })
})

await check('new episodes are looked for on this device once the server keeps refusing its address, and only until it is back', async () => {
  let refuse = false
  let later = 0
  let built = 0
  let server
  const aired = Array.from({ length: 6 }, (_, i) => ({ airingAt: Math.floor(Date.now() / 1000) - 3600 * (i + 1), episode: i + 1, media: { id: 77777, title: { romaji: 'Airing Test' }, episodes: 12 } }))
  const schedule = { data: { Page: { pageInfo: { hasNextPage: false }, airingSchedules: aired } } }
  await withUpstream((req, res) => { if (refuse) res.statusCode = 404; res.end(refuse ? '' : doneLine(0, false)) }, async ({ srv }) => {
    server = srv
    await srv.syncDelta()
    assert.ok(Date.parse(srv.getStatus().catchup.lastCatchupAt) > Date.now() - 60_000, 'what the server brought is not looked for again')
    assert.equal((await srv.catchupSweep()).skipped, 'disabled')
    refuse = true
    await srv.syncDelta({ force: true })
    assert.equal(srv.getStatus().upstream.status, 'degraded', 'an address that worked is not called refused after one answer')
    assert.equal((await srv.catchupSweep()).skipped, 'disabled', 'one refusal is no reason yet')
    later = 2 * 60_000
    await srv.syncDelta({ force: true })
    assert.equal(srv.getStatus().upstream.status, 'refused')
    assert.equal((await srv.catchupSweep()).skipped, 'disabled')
    later = 31 * 60_000
    refuse = false
    assert.equal((await srv.catchupSweep()).skipped, 'disabled', 'the server is asked once more first')
    refuse = true
    await srv.syncDelta({ force: true })
    later = 62 * 60_000
    await srv.syncDelta({ force: true })
    assert.equal(srv.getStatus().catchup.enabled, true)
    assert.equal((await srv.catchupSweep()).built, 3, 'it stops where the server came back')
    assert.equal(srv.getStatus().catchup.enabled, false)
  }, {
    autoCatchup: true,
    autoDeltaSync: true,
    refreshMinutes: 0,
    nowFn: () => Date.now() + later,
    fetchImpl: async (url, init) => (/anilist\.co/i.test(String(url)) ? new Response(JSON.stringify(schedule), { status: 200, headers: { 'content-type': 'application/json' } }) : fetch(url, init)),
    buildMiss: async () => { if (++built === 3) { refuse = false; await server.syncDelta({ force: true }) } return listOf('new') }
  })
})

await check('a server silent for hours is not waited for: this device renews its lists itself until it is back', async () => {
  later = 0
  let down = false
  let built = 0
  const answer = () => new Response([doneLine(0, false)].join('\n'))
  const schedule = { data: { Page: { pageInfo: { hasNextPage: false }, airingSchedules: [{ airingAt: Math.floor(Date.now() / 1000) - 3600, episode: 3, media: { id: 77777, title: { romaji: 'Airing Test' }, episodes: 12 } }] } } }
  await withUpstream(() => {}, async ({ srv, base }) => {
    assert.equal((await srv.syncDelta({ force: true })).ok, true)
    srv.writeCached(7, 1, listOf('old', new Date(Date.now() - 5 * 86400_000).toISOString()), { fromUpstream: true })
    down = true
    await srv.syncDelta({ force: true })
    assert.equal(srv.getStatus().upstream.status, 'degraded')
    assert.equal((await srv.catchupSweep()).skipped, 'disabled', 'a short outage passes')
    later = 7 * 3600_000
    const open = () => fetch(`${base}/anime/anilist/7/1.rank.json?status=RELEASING`)
    assert.equal((await open()).headers.get('x-local-stale'), '1')
    assert.equal((await srv.catchupSweep()).built, 1)
    for (let i = 0; i < 100 && built < 2; i++) await new Promise((r) => setTimeout(r, 10))
    assert.equal(built, 2, 'the new episode and the old list')
    down = false
    later += 31 * 60_000
    assert.equal((await srv.catchupSweep()).skipped, 'disabled', 'it answers again')
    assert.equal(srv.getStatus().upstream.status, 'ok')
  }, {
    autoCatchup: true, autoDeltaSync: true, refreshMinutes: 0, nowFn: () => Date.now() + later, resolveMedia: async (id) => ({ id }),
    fetchImpl: async (url) => { if (/anilist\.co/i.test(String(url))) return new Response(JSON.stringify(schedule), { headers: { 'content-type': 'application/json' } }); if (down) throw new TypeError('fetch failed'); return answer() },
    buildMiss: async () => { built++; return listOf('new') }
  })
})

await check('how long an address has been refused is remembered over a restart, and never the address itself', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-local-index-refused-'))
  let later = 0
  const session = async (port, run) => {
    const srv = createEmbeddedLocalIndexServer({ dataDir: path.join(tmp, 'cache'), seedDir: path.join(tmp, 'seed'), port, upstreamUrl: 'http://127.0.0.1:9/private-path', autoCatchup: true, refreshMinutes: 0, autoDeltaSync: true, yieldMs: 0, nowFn: () => Date.now() + later, fetchImpl: async (url) => (/anilist\.co/i.test(String(url)) ? new Response(JSON.stringify({ data: { Page: { pageInfo: { hasNextPage: false }, airingSchedules: [] } } }), { headers: { 'content-type': 'application/json' } }) : new Response('', { status: 403 })), buildMiss: async () => listOf('new') })
    try { await srv.start(); await run(srv) } finally { await srv.destroy() }
  }
  try {
    await session(await freePort(), async (srv) => { await srv.syncDelta({ force: true }); assert.equal((await srv.catchupSweep()).skipped, 'disabled') })
    assert.equal(fs.readFileSync(path.join(tmp, 'cache', 'delta-sync-state.json'), 'utf8').includes('private-path'), false)
    later = 86400_000
    await session(await freePort(), async (srv) => {
      assert.equal(srv.getStatus().upstream.status, 'refused', 'known before the server is asked')
      assert.notEqual((await srv.catchupSweep()).skipped, 'disabled')
      const mine = `http://127.0.0.1:${srv.getStatus().port}`
      srv.setUpstreamUrl(mine)
      assert.equal(srv.getStatus().upstream.status, 'off', 'its own address is no server')
      srv.setUpstreamUrl('http://127.0.0.1:9/private-path')
      assert.equal(srv.getStatus().upstream.status, 'refused')
      srv.purgeData()
      assert.equal(srv.getStatus().upstream.status, 'ready', 'cleared means nothing is known')
    })
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
})

await check('switching the index off and clearing it in the middle of a sync leaves no trace of that sync', async () => {
  let cut = null
  await withUpstream((req, res, asked) => {
    const since = sinceOf(req.url)
    if (cut && since > 0) { const now = cut; cut = null; now(); setTimeout(() => res.end([epLine(2, 2000), doneLine(2000, true)].join('\n')), 30); return }
    const next = Math.min(3, Math.floor(since / 1000) + 1)
    res.end([epLine(next, next * 1000), doneLine(next * 1000, next < 3)].join('\n'))
  }, async ({ srv }) => {
    cut = () => { srv.stop(); srv.purgeData() }
    assert.equal((await srv.syncDelta()).skipped, 'stopped')
    await srv.start()
    assert.equal((await srv.syncDelta()).synced, 3)
    for (const ep of [1, 2, 3]) assert.ok(srv.readCached(7, ep), `episode ${ep}`)
  })
})

await check('a refused private address is reported, and local results are still served', async () => {
  await withUpstream((req, res) => { res.statusCode = 404; res.end() }, async ({ srv, base }) => {
    srv.writeCached(7, 1, listOf('kept'))
    const sync = await srv.syncDelta()
    assert.equal(sync.ok, false)
    assert.match(srv.getStatus().deltaSync.lastError, /did not accept this address/)
    const res = await fetch(`${base}/anime/anilist/7/1.rank.json?cachedOnly=1`)
    assert.equal(res.status, 200)
    assert.equal(srv.getStatus().upstream.status, 'refused')
  })
  // A refusal does not pass like an outage: an airing show's old list is still renewed on this device, by either way of asking.
  const old = () => listOf('old', new Date(Date.now() - 5 * 86400_000).toISOString())
  for (const ask of [
    (base) => fetch(`${base}/anime/anilist/7/1.rank.json?status=RELEASING`),
    (base) => fetch(`${base}/rank/stream`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode: 1, mediaStatus: 'RELEASING' }) })
  ]) {
    let rebuilt = 0
    const events = []
    await withUpstream((req, res) => { res.statusCode = 404; res.end() }, async ({ srv, base }) => {
      srv.writeCached(7, 1, old(), { fromUpstream: true })
      await (await ask(base)).text()
      for (let i = 0; i < 100 && !rebuilt; i++) await new Promise((r) => setTimeout(r, 10))
      assert.equal(rebuilt, 1, 'the old list is renewed')
      assert.equal(srv.getStatus().upstream.status, 'refused')
      assert.ok(events.includes('refused'), 'and the screen is told')
    }, { resolveMedia: async (id) => ({ id }), buildMiss: async () => { rebuilt++; return listOf('new') }, onStatusChange: (st) => events.push(st.upstream.status) })
  }
  // The address works again: the screen hears that too.
  let refuse = true
  const heard = []
  await withUpstream((req, res) => { if (refuse) { res.statusCode = 404; return res.end() } res.end(doneLine(0, false)) }, async ({ srv }) => {
    await srv.syncDelta()
    refuse = false
    await srv.syncDelta({ force: true })
    assert.equal(heard.at(-1), 'ok')
  }, { onStatusChange: (st) => heard.push(st.upstream.status) })
  // An index that simply has no such episode says so in JSON: that is no refusal.
  await withUpstream((req, res) => { res.statusCode = 404; res.setHeader('content-type', 'application/json'); res.end('{"error":"not found"}') }, async ({ srv, base }) => {
    await fetch(`${base}/anime/anilist/7/1.rank.json?cachedOnly=1`)
    assert.equal(srv.getStatus().upstream.status, 'ok')
    assert.equal((await srv.syncDelta()).skipped, 'unsupported')
  })
})

await check('no time from the future keeps new episodes away: not of a file at the server, nor of a clock that was wrong', async () => {
  const YEAR = 365 * 86400_000
  const start = Date.now() - 3600_000
  const files = [[1, start], [2, start + YEAR]]
  const sends = (req, res) => {
    const since = Number(new URL(req.url, 'http://x').searchParams.get('since'))
    const news = files.filter(([, at]) => at > since).sort((a, b) => a[1] - b[1])
    res.end([...news.map(([ep, at]) => epLine(ep, at)), doneLine(Math.max(since, ...news.map(([, at]) => at)), false)].join('\n') + '\n')
  }
  await withUpstream(sends, async ({ srv }) => {
    assert.equal((await srv.syncDelta({ force: true })).synced, 2)
    files.push([3, start + 1000], [4, start + 2000])
    assert.equal((await srv.syncDelta({ force: true })).ok, true)
    assert.ok(srv.readCached(7, 3) && srv.readCached(7, 4))
  })
  let shift = 200 * 86400_000
  await withUpstream(sends, async ({ srv, asked, tmp }) => {
    await srv.syncDelta()
    shift = 0
    const before = asked.length
    assert.equal((await srv.syncDelta()).ok, true, 'a day that is still to come was no sync')
    assert.ok(asked.length > before)
    assert.equal((await srv.syncDelta()).skipped, 'fresh')
    assert.ok(JSON.parse(fs.readFileSync(path.join(tmp, 'cache', 'delta-sync-state.json'), 'utf8')).cursorMs <= Date.now())
  }, { nowFn: () => Date.now() + shift })
  // What an earlier version wrote down.
  const old = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-local-index-ahead-'))
  try {
    await withUpstream(sends, async ({ server }) => {
      const host = new URL(server).host
      const address = { id: createHash('sha256').update(`${server}/private-path`).digest('hex').slice(0, 16), since: 1, worked: true, refused: false, refusedSince: 0, downSince: 0 }
      fs.writeFileSync(path.join(old, 'delta-sync-state.json'), JSON.stringify({ cursorMs: start + YEAR, lastSyncAt: 0, upstreamHost: host, address }))
      const srv = createEmbeddedLocalIndexServer({ dataDir: old, seedDir: path.join(old, 'seed'), port: await freePort(), upstreamUrl: `${server}/private-path`, autoCatchup: false, autoDeltaSync: false, yieldMs: 0 })
      try {
        await srv.start()
        const { pages } = await srv.syncDelta({ force: true, maxPages: 1 })
        assert.equal(pages, 1)
        assert.ok(srv.readCached(7, 3))
      } finally { await srv.destroy() }
    })
  } finally { fs.rmSync(old, { recursive: true, force: true }) }
  // A time that is none does not end the sync.
  await withUpstream((req, res) => res.end(`${JSON.stringify({ type: 'ep', id: 7, ep: 1, mtimeMs: 9e15, payload: { ...listOf('ep 1'), builtAt: 'never' } })}\n${epLine(2, 5000)}\n${doneLine(5000, false)}\n`), async ({ srv }) => {
    const { ok, synced } = await srv.syncDelta({ force: true })
    assert.deepEqual([ok, synced], [true, 2])
  })
})

await check('a server without a live search that says its list is old: this device looks, and the list is shown once', async () => {
  const urls = []
  for (const [ageMs, swr] of [[10 * 60_000, true], [20 * 86400_000, true], [10 * 60_000, false]]) {
    await withUpstream((req, res) => {
      urls.push(req.url)
      const isLive = req.url.includes('/rank/stream')
      res.writeHead(isLive ? 404 : 200, { 'content-type': 'application/json', 'x-local-stale': '1' })
      res.end(JSON.stringify(isLive ? { error: 'not found' } : listOf('theirs', new Date(Date.now() - ageMs).toISOString())))
    }, async ({ base }) => {
      const text = await fetch(`${base}/rank/stream`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode: 1, swr, mediaStatus: 'RELEASING' }) }).then((res) => res.text())
      const lines = text.trim().split('\n').map((line) => JSON.parse(line)).filter((line) => line.list)
      assert.deepEqual(lines.map((line) => line.type), ['partial', 'done'], `${ageMs} ${swr}`)
      assert.equal(JSON.stringify(lines[1]).includes('ours'), swr, `${ageMs} ${swr}`)
    }, { resolveMedia: async (id) => ({ id }), buildMiss: async () => listOf('ours') })
  }
  assert.ok(urls.some((url) => url.includes('status=RELEASING')))
})

await check('the page of the app while it is worked on is its own only then', async () => {
  for (const isDevelopment of [true, undefined]) await withUpstream(() => {}, async ({ base }) => {
    const seen = []
    for (const origin of ['http://localhost:5000', 'http://127.0.0.1:5002', 'http://localhost:3000']) seen.push((await fetch(`${base}/latest.json`, { headers: { origin } })).status)
    assert.deepEqual(seen, isDevelopment ? [200, 200, 403] : [403, 403, 403])
  }, { upstreamUrl: '', isDevelopment })
})

await check('a list that comes slowly is waited for, a server that goes silent in the middle is not', async () => {
  for (const isSilent of [false, true]) {
    const list = { ...listOf('theirs'), note: 'x'.repeat(40_000) }
    await withUpstream((req, res) => {
      const text = req.url.includes('/rank/stream') ? '' : JSON.stringify(list)
      res.writeHead(text ? 200 : 404, { 'content-type': 'application/json' })
      if (!text) return res.end('{}')
      let at = 0
      const next = () => {
        if (res.destroyed || (isSilent && at > 20_000)) return
        res.write(text.slice(at, at += 4000))
        if (at >= text.length) res.end()
        else setTimeout(next, 150)
      }
      next()
    }, async ({ srv, base }) => {
      const from = Date.now()
      const texts = [await fetch(`${base}/anime/anilist/7/2.rank.json`).then((res) => res.text()), await askRank(base, '/rank', '1080')]
      assert.deepEqual(texts.map((text) => text.includes('theirs')), [!isSilent, !isSilent], `silent: ${isSilent}`)
      if (!isSilent) assert.ok(Date.now() - from > 1500, 'longer than it may be silent for')
      assert.equal(srv.getStatus().upstream.status === 'ok', !isSilent)
    }, { upstreamTimeoutMs: 700, resolveMedia: async (id) => ({ id }), buildMiss: async () => listOf('ours') })
  }
})

await check('an error with a long page leaves no connection open', async () => {
  for (const [status, type] of [[503, 'text/html'], [200, 'text/html'], [403, 'text/html'], [404, 'application/json']]) {
    const open = new Set()
    let asked = 0
    await withUpstream((req, res) => {
      asked++
      open.add(req.socket)
      req.socket.once('close', () => open.delete(req.socket))
      res.writeHead(status, { 'content-type': type })
      res.end(Buffer.alloc(2_000_000, 'x'))
    }, async ({ srv, base, server }) => {
      for (const ask of [(n) => askRankStream(base, n), (n) => askRankOf(base, 10 + n), () => srv.syncDelta({ force: true })]) {
        for (let n = 1; n <= 4; n++) {
          await ask(n)
          srv.setUpstreamUrl(`${server}/private-path`) // asked again at once
        }
        // By and by they are closed anyway: it has to be at once. One is kept for the next question.
        await new Promise((resolve) => setTimeout(resolve, 300))
        assert.ok(asked >= 4 && open.size <= 1, `${status} ${type} ${ask}: ${open.size} open after ${asked}`)
        asked = 0
      }
    }, { upstreamCooldownMs: 0, resolveMedia: async (id) => ({ id }), buildMiss: async () => listOf('ours') })
  }
})

await check('however often the connection is lost, a sync brings every episode in the end', async () => {
  let seed = 11
  const random = (below) => (seed = (seed * 48271) % 2147483647) % below
  const files = Array.from({ length: 24 }, (_, i) => [i + 1, 1_700_000_000_000 + Math.floor(i / 6) * 1000]) // six share a time each
  for (let round = 0; round < 8; round++) await withUpstream((req, res) => {
    const since = Number(new URL(req.url, 'http://x').searchParams.get('since'))
    const news = files.filter(([, at]) => at > since)
    if (random(4) === 0) { res.statusCode = 503; return res.end() }
    const text = [...news.map(([ep, at]) => epLine(ep, at)), doneLine(Math.max(since, ...news.map(([, at]) => at)), false)].join('\n') + '\n'
    if (random(6) === 0) return res.end(text)
    res.writeHead(200)
    res.write(text.slice(0, 1 + random(text.length)), () => setTimeout(() => res.destroy(), 2))
  }, async ({ srv }) => {
    let isDone = false
    for (let n = 0; n < 60 && !isDone; n++) isDone = (await srv.syncDelta({ force: true })).ok === true
    assert.ok(isDone)
    assert.deepEqual(files.filter(([ep]) => !srv.readCached(7, ep)), [])
  }, { upstreamCooldownMs: 0 })
})

await check('whatever a server says, after hours without new episodes from it this device looks for them itself', async () => {
  const HOUR = 3600_000
  const works = (res) => res.end(`${doneLine(0, false)}\n`)
  const says = (status, type = 'application/json') => (res) => { res.writeHead(status, { 'content-type': type }); res.end('{}') }
  const cases = Object.entries({
    works: [works, false],
    ...Object.fromEntries([400, 403, 405, 410, 418, 421, 429, 500, 503].map((status) => [status, [says(status), true]])),
    'a page': [says(200, 'text/html'), true],
    'cut short': [(res) => { res.writeHead(200); res.write('{"type":', () => res.destroy()) }, true]
  })
  // Lists can come all the while, and somebody asks for one every hour or nobody does.
  const days = async ([name, [sync, isTakenOver]], hasLists, isAsked) => {
    let now = Date.now()
    let sweeps = 0
    const looked = new Set()
    await withUpstream((req, res) => {
      if (req.url.includes('/sync/')) return sync(res)
      if (!hasLists) return sync === works ? says(404)(res) : sync(res)
      res.end(req.url.includes('/stream') ? `${JSON.stringify({ type: 'done', list: listOf('theirs') })}\n` : JSON.stringify(listOf('theirs')))
    }, async ({ srv, base }) => {
      for (let hour = 0; hour < 12; hour++) {
        now += HOUR
        await srv.syncDelta()
        now += HOUR / 12
        // A connection that was idle for a while can be closed at that very moment: a browser asks again then.
        if (isAsked) await askRankOf(base, 1000 + hour).catch(() => askRankOf(base, 1000 + hour))
        sweeps++
        await srv.catchupSweep()
      }
      const where = `${name}, lists: ${hasLists}, asked: ${isAsked}`
      assert.equal(looked.size > 0, isTakenOver, where)
      assert.ok(looked.size < 12, `${where}: not from the first hour on`)
      assert.equal(srv.getStatus().upstream.isBehind || srv.getStatus().upstream.status === 'refused', isTakenOver, where)
      // Once it syncs again it is left to the server.
      sync = works
      now += HOUR
      while ((await srv.syncDelta({ force: true })).skipped) await new Promise((resolve) => setTimeout(resolve, 5)) // a look for episodes can have started one
      looked.clear()
      sweeps++
      await srv.catchupSweep()
      assert.deepEqual([looked.size, srv.getStatus().upstream.isBehind], [0, false], where)
    }, {
      nowFn: () => now,
      autoCatchup: true,
      upstreamCooldownMs: 60_000,
      syncIdleMs: 10_000, // a busy machine is not a silent server
      deltaSyncIntervalMs: 24 * HOUR,
      resolveMedia: async (id) => ({ id }),
      buildMiss: async ({ episode }) => { if (episode < 1000) looked.add(episode); return listOf('ours') },
      fetchImpl: (url, init) => String(url).startsWith('http://127.0.0.1') ? fetch(url, init) : Promise.resolve(new Response(JSON.stringify({ data: { Page: { pageInfo: { hasNextPage: false }, airingSchedules: [{ airingAt: Math.floor(now / 1000) - 60, episode: 1 + sweeps, media: { id: 7 } }] } } }), { headers: { 'content-type': 'application/json' } }))
    })
  }
  await Promise.all(cases.flatMap((one) => [[true, true], [true, false], [false, true], [false, false]].map(([hasLists, isAsked]) => days(one, hasLists, isAsked))))
})

await check('a list with nothing in it is looked for again, and what is cleared is gone', async () => {
  let later = 0
  await withUpstream(() => {}, async ({ srv, base }) => {
    srv.writeCached(7, 1, { sections: { recommended: [], raw: [] } })
    const ask = async () => { const res = await fetch(`${base}/requests`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode: 1 }) }); await res.text(); return res.status }
    assert.equal(await ask(), 200)
    later = 3 * 3600_000
    assert.equal(await ask(), 202)
    for (let n = 0; n < 100 && !String(srv.readCached(7, 1)?.json).includes('ours'); n++) await new Promise((resolve) => setTimeout(resolve, 10))
    const latest = async () => (await fetch(`${base}/latest.json`)).text()
    assert.ok((await latest()).includes('"anilistId":7'))
    srv.purgeData({ includeCache: true })
    assert.equal((await latest()).includes('"anilistId":7'), false)
  }, { upstreamUrl: '', nowFn: () => Date.now() + later, resolveMedia: async (id) => ({ id }), buildMiss: async () => listOf('ours') })
})

await check('a server without a live search is asked for its list, and a list with nothing in it is not shown while it looks', async () => {
  const ours = { resolveMedia: async (id) => ({ id }), buildMiss: async () => listOf('ours') }
  let later = 0
  await withUpstream((req, res) => {
    const isLive = req.url.includes('/rank/stream')
    res.writeHead(isLive ? 404 : 200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(isLive ? { error: 'not found' } : listOf('theirs')))
  }, async ({ base }) => {
    const text = await askRankStream(base, 1)
    assert.deepEqual([text.includes('theirs'), text.includes('ours')], [true, false])
    // For whoever wants a newer one that is no answer: this device looks as well.
    const lines = (await fetch(`${base}/rank/stream`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 7, episode: 2, fresh: true }) }).then((res) => res.text())).trim().split('\n').map((line) => JSON.parse(line))
    assert.ok(lines.some((line) => line.type === 'partial' && JSON.stringify(line).includes('theirs')))
    assert.deepEqual([lines.at(-1).type, JSON.stringify(lines.at(-1)).includes('ours')], ['done', true])
  }, ours)
  // One that says it is at work, and one that says nothing: then this device looks.
  for (const isAtWork of [true, false]) await withUpstream((req, res) => { if (isAtWork) res.write('{"type":"progress"}\n'); setTimeout(() => res.end(`${JSON.stringify({ type: 'done', list: listOf('theirs') })}\n`), 400) }, async ({ srv, base }) => {
    later = 0
    srv.writeCached(7, 1, { sections: { recommended: [], raw: [] } })
    later = 30 * 86400_000 // long enough to look again
    const text = await askRankStream(base, 1)
    assert.deepEqual([text.includes('theirs'), text.includes('ours'), text.includes('"partial"')], [isAtWork, !isAtWork, false], text)
  }, { streamFirstMs: 100, streamIdleMs: 5000, nowFn: () => Date.now() + later, ...ours })
})

await check('episodes saved in the same millisecond all reach the other side', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-local-index-ties-'))
  const srv = createEmbeddedLocalIndexServer({ dataDir: path.join(tmp, 'cache'), seedDir: path.join(tmp, 'seed'), port: await freePort(), autoCatchup: false })
  try {
    const { localUrl } = await srv.start()
    for (const ep of [1, 2, 3, 4]) {
      srv.writeCached(7, ep, listOf(`ep ${ep}`))
      const at = new Date(ep === 1 ? 1_700_000_000_000 : 1_700_000_005_000)
      fs.utimesSync(path.join(tmp, 'cache', 'anilist', '7', `${ep}.rank.json.gz`), at, at)
    }
    const got = []
    let since = 0
    for (let page = 0; page < 5; page++) {
      const lines = (await (await fetch(`${localUrl}/sync/delta.ndjson?since=${since}&limit=2`)).text()).trim().split('\n').map((l) => JSON.parse(l))
      got.push(...lines.filter((l) => l.type === 'ep').map((l) => l.ep))
      const done = lines.at(-1)
      since = done.nextSince
      if (!done.hasMore) break
    }
    assert.deepEqual(got.sort(), [1, 2, 3, 4])
  } finally {
    await srv.destroy()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

await check('a damaged file on the server is passed over, and a server that repeats itself is not asked again and again', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-local-index-damaged-'))
  const srv = createEmbeddedLocalIndexServer({ dataDir: path.join(tmp, 'cache'), seedDir: path.join(tmp, 'seed'), port: await freePort(), autoCatchup: false })
  try {
    const { localUrl } = await srv.start()
    for (const ep of [1, 2]) {
      srv.writeCached(7, ep, listOf(`ep ${ep}`))
      const file = path.join(tmp, 'cache', 'anilist', '7', `${ep}.rank.json.gz`)
      if (ep === 1) fs.writeFileSync(file, 'damaged')
      fs.utimesSync(file, new Date(1_700_000_000_000 + ep * 1000), new Date(1_700_000_000_000 + ep * 1000))
    }
    const page = async (since) => (await (await fetch(`${localUrl}/sync/delta.ndjson?since=${since}&limit=1`)).text()).trim().split('\n').map((l) => JSON.parse(l))
    const first = (await page(0)).at(-1)
    assert.deepEqual([first.hasMore, first.nextSince], [true, 1_700_000_001_000])
    assert.equal((await page(first.nextSince))[0].ep, 2)
  } finally {
    await srv.destroy()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
  await withUpstream((req, res) => { res.end(doneLine(0, true)) }, async ({ srv, asked }) => {
    assert.equal((await srv.syncDelta()).ok, false)
    assert.equal(asked.length, 1)
  })
})

await check('the old index answers while a new one downloads, and survives a broken download', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-local-index-swap-'))
  const row = { btih: 'b'.repeat(40), name: '[Group] Show - 01 [1080p].mkv', seeders: 5 }
  const seed = makeSeedTarZst([{ id: 7, ep: 1, anilistId: 7, episode: 1, rows: [row], answer: { pick: { ranked: [], winner: { hash: row.btih } } } }])
  let mode = 'good'
  let release = null
  const host = http.createServer((req, res) => {
    if (mode === 'good') return res.end(seed)
    res.setHeader('content-length', seed.length)
    res.write(seed.subarray(0, 40))
    release = () => { if (mode === 'cut') res.destroy(); else res.end(Buffer.alloc(seed.length - 40, 7)) }
  })
  await new Promise((resolve) => host.listen(0, '127.0.0.1', resolve))
  const seedUrl = `http://127.0.0.1:${host.address().port}/seed.tar.zst`
  const srv = createEmbeddedLocalIndexServer({ dataDir: path.join(tmp, 'cache'), seedDir: path.join(tmp, 'seed'), port: await freePort(), autoCatchup: false })
  try {
    await srv.start()
    await srv.downloadAndImportSeed({ seedUrl })
    assert.equal(srv.getStatus().seedReady, true)
    for (const broken of ['cut', 'damaged']) {
      mode = broken
      release = null
      const job = srv.downloadAndImportSeed({ seedUrl, force: true }).then(() => 'done', () => 'failed')
      while (!release) await new Promise((r) => setTimeout(r, 5))
      assert.equal(srv.getStatus().seedReady, true, 'ready during the download')
      assert.ok(srv.readCached(7, 1), 'and answering')
      release()
      assert.equal(await job, 'failed', broken)
      assert.ok(srv.getStatus().seedReady && srv.readCached(7, 1), `the old index is untouched after a ${broken} download`)
      assert.deepEqual(fs.readdirSync(path.join(tmp, 'seed')).filter((n) => n.startsWith('.seed-stage-')), [], 'nothing is left behind')
    }
  } finally {
    await srv.destroy()
    host.closeAllConnections?.()
    await new Promise((resolve) => host.close(resolve))
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

await check('started twice at once it runs, and stopped while it starts it is off', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-lidx-turn-'))
  const port = await freePort()
  const server = createEmbeddedLocalIndexServer({ dataDir: path.join(tmp, 'cache'), seedDir: path.join(tmp, 'seed'), port, autoCatchup: false, log: () => {} })
  const answers = () => fetch(`http://127.0.0.1:${port}/healthz`).then((res) => res.ok, () => false)
  try {
    await Promise.all([server.start({ port }), server.start({ port })])
    assert.deepEqual([server.getStatus().running, server.getStatus().portInUse, server.getStatus().lastError, await answers()], [true, false, null, true])
    await server.stop()
    const started = server.start({ port })
    await server.stop()
    await started
    assert.deepEqual([server.getStatus().running, await answers()], [false, false])
    // Another place asked for meanwhile is no matter of the first.
    const other = http.createServer().listen(0, '127.0.0.1')
    await new Promise((resolve) => other.once('listening', resolve))
    const [first, second] = await Promise.allSettled([server.start({ port: other.address().port }), server.start({ port })])
    assert.deepEqual([first.reason?.code, second.status, await answers()], ['EADDRINUSE', 'fulfilled', true])
    await new Promise((resolve) => other.close(resolve))
  } finally {
    await server.destroy()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

await check('the status names no private address and no server with a key in its name when one fails', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-lidx-err-'))
  let port = await freePort()
  const [files, index] = ['aB3dE6fG9hJ2kL5mN8pQ', 'xY9zW8vU7tS6rQ5pO4nM']
  const fetchImpl = async (url) => { throw new Error(`getaddrinfo ENOTFOUND ${new URL(url).hostname} (${url})`) }
  const make = () => createEmbeddedLocalIndexServer({ dataDir: path.join(tmp, 'cache'), seedDir: path.join(tmp, 'seed'), port, autoCatchup: false, fetchImpl, sourcesUrl: `https://${files}.invalid/PLAIN/sources.json`, upstreamUrl: `https://${index}.invalid/PLAIN-path`, log: () => {} })
  let server = make()
  const look = async () => { const text = await (await fetch(`http://127.0.0.1:${port}/health.json`)).text(); assert.equal(new RegExp(`PLAIN|${files}|${index}`, 'i').test(text), false, text); return JSON.parse(text) }
  try {
    await server.start({ port })
    await server.downloadAndImportSeed().catch(() => {})
    await server.syncDelta({ force: true })
    const { lastError, deltaSync } = await look()
    for (const text of [lastError, deltaSync.lastError]) assert.match(text, /\(hidden\)\.invalid/)
    // One an earlier version has written down.
    await server.destroy()
    const file = path.join(tmp, 'cache', 'delta-sync-state.json')
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), lastError: `failed https://${index}.invalid/PLAIN-path/sync` }))
    port = await freePort() // another one, or a connection to the first is taken up again
    server = make()
    await server.start({ port })
    await look()
  } finally {
    await server.destroy()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

await check('an episode that could not be written down is built again when it is asked for', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-lidx-unsaved-'))
  const port = await freePort()
  let builds = 0
  const server = createEmbeddedLocalIndexServer({ dataDir: path.join(tmp, 'cache'), seedDir: path.join(tmp, 'seed'), port, autoCatchup: false, log: () => {}, fetchImpl: async () => new Response(JSON.stringify({ data: { Media: { id: 42, title: { romaji: 'Show' }, status: 'RELEASING' } } })), buildMiss: async () => { builds++; return { sections: { recommended: [{ hash: 'a'.repeat(40), title: 'Show - 01' }] } } } })
  try {
    await server.start({ port })
    const folder = path.join(tmp, 'cache', 'anilist', '42')
    fs.mkdirSync(path.dirname(folder), { recursive: true })
    fs.writeFileSync(folder, 'in the way')
    await server.buildEpisode(42, 1, { fresh: true })
    assert.equal(server.readCached(42, 1), null)
    fs.rmSync(folder)
    const ask = async () => (await fetch(`http://127.0.0.1:${port}/requests`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 42, episode: 1, fresh: true }) })).status
    assert.equal(await ask(), 202)
    for (let n = 0; n < 200 && !server.readCached(42, 1); n++) await new Promise((resolve) => setTimeout(resolve, 10))
    assert.deepEqual([builds, !!server.readCached(42, 1), await ask()], [2, true, 200])
  } finally {
    await server.destroy()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

await check('a port that was taken is tried again until it is free, and not once the index is switched off', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-lidx-port-'))
  const server = createEmbeddedLocalIndexServer({ dataDir: path.join(tmp, 'cache'), seedDir: path.join(tmp, 'seed'), autoCatchup: false, log: () => {}, portRetryMs: 30 })
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  try {
    for (const isStopped of [false, true]) {
      const other = http.createServer().listen(0, '127.0.0.1')
      await new Promise((resolve) => other.once('listening', resolve))
      await assert.rejects(server.start({ port: other.address().port }))
      await wait(100)
      assert.deepEqual([server.getStatus().running, server.getStatus().portInUse], [false, true])
      if (isStopped) await server.stop()
      await new Promise((resolve) => other.close(resolve))
      for (let n = 0; n < (isStopped ? 20 : 300) && !server.getStatus().running; n++) await wait(10)
      assert.equal(server.getStatus().running, !isStopped)
      await server.stop()
    }
  } finally {
    await server.destroy()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

await check('a page of a sync leaves the window its turn while the saved lists are looked through', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-lidx-walk-'))
  const port = await freePort()
  const server = createEmbeddedLocalIndexServer({ dataDir: path.join(tmp, 'cache'), seedDir: path.join(tmp, 'seed'), port, autoCatchup: false, log: () => {} })
  const { statSync } = fs
  let inRow = 0
  let most = 0
  let isOver = false
  const turn = () => { inRow = 0; if (!isOver) setImmediate(turn) }
  try {
    for (let id = 1; id <= 60; id++) {
      fs.mkdirSync(path.join(tmp, 'cache', 'anilist', String(id)), { recursive: true })
      for (let ep = 1; ep <= 10; ep++) fs.writeFileSync(path.join(tmp, 'cache', 'anilist', String(id), `${ep}.rank.json.gz`), '')
    }
    await server.start({ port })
    fs.statSync = (...args) => { most = Math.max(most, ++inRow); return statSync(...args) }
    setImmediate(turn)
    const text = await (await fetch(`http://127.0.0.1:${port}/sync/delta.ndjson?since=${Date.now() + 86_400_000}`)).text()
    assert.match(text, /"type":"done"/)
    assert.ok(most > 50 && most <= 120, `${most} files in one go`)
  } finally {
    isOver = true
    fs.statSync = statSync
    await server.destroy()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

await check('a sync with a silent server ends at once when the index is stopped or given another server', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-lidx-drop-'))
  let open = 0
  const silent = http.createServer((req, res) => { open++; res.on('close', () => { open-- }) }).listen(0, '127.0.0.1')
  await new Promise((resolve) => silent.once('listening', resolve))
  const server = createEmbeddedLocalIndexServer({ dataDir: path.join(tmp, 'cache'), seedDir: path.join(tmp, 'seed'), port: await freePort(), autoCatchup: false, log: () => {}, upstreamUrl: `http://127.0.0.1:${silent.address().port}/key` })
  const until = async (isSo) => { for (let n = 0; n < 300 && !isSo(); n++) await new Promise((resolve) => setTimeout(resolve, 10)); return isSo() }
  try {
    for (const drop of [() => server.setUpstreamUrl(`http://127.0.0.1:${silent.address().port}/other`), () => server.stop()]) {
      await server.start()
      const sync = server.syncDelta({ force: true })
      assert.ok(await until(() => open > 0))
      await drop()
      assert.ok(await until(() => open === 0), 'the connection is let go')
      assert.equal((await sync).skipped, 'stopped')
    }
  } finally {
    await server.destroy()
    silent.closeAllConnections()
    await new Promise((resolve) => silent.close(resolve))
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

await check('a sync that brings as much as its time allows over a slow connection does not count as none', async () => {
  let now = Date.parse('2026-12-25T10:00:00Z')
  for (const isBringing of [true, false]) {
    await withUpstream((req, res) => {
      let ep = Math.floor(sinceOf(req.url) / 1000)
      const drip = setInterval(() => { res.write(isBringing ? `${epLine(++ep, ep * 1000)}\n` : ' ') }, 40)
      res.on('close', () => clearInterval(drip))
    }, async ({ srv }) => {
      for (let round = 0; round < 2; round++) {
        const { ok, synced } = await srv.syncDelta({ force: true })
        assert.deepEqual([ok, synced > 0], [false, isBringing])
        now += 7 * 3600_000
      }
      assert.equal(srv.getStatus().upstream.isBehind, !isBringing)
    }, { nowFn: () => now, syncMaxMs: 500 })
  }
})

await check('a search that fails says so without the address and key in its error', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-lidx-say-'))
  const port = await freePort()
  const server = createEmbeddedLocalIndexServer({
    dataDir: path.join(tmp, 'cache'), seedDir: path.join(tmp, 'seed'), port, autoCatchup: false, log: () => {},
    fetchImpl: async () => new Response(JSON.stringify({ data: { Media: { id: 42, title: { romaji: 'Show' }, status: 'RELEASING' } } })),
    buildMiss: async () => { throw new Error('failed https://site.example/PLAIN-path/api?apikey=PLAIN-key') }
  })
  try {
    await server.start({ port })
    const body = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anilistId: 42, episode: 1 }) }
    for (const [at, init] of [['/anime/anilist/42/1.rank.json'], ['/rank', body], ['/rank/stream', body]]) {
      const text = await (await fetch(`http://127.0.0.1:${port}${at}`, init)).text()
      assert.ok(text.includes('failed site.example') && !text.includes('PLAIN'), `${at}: ${text}`)
    }
  } finally {
    await server.destroy()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

await check('with a long way to catch up a phone syncs once a day unless it is told to go on, a PC every time', async () => {
  let now = Date.parse('2026-12-25T10:00:00Z')
  for (const syncsOnceADay of [true, false]) {
    await withUpstream((req, res) => { // as many pages as anyone asks for
      const since = sinceOf(req.url)
      res.end(`${epLine(since / 1000 + 1, since + 1000)}\n${doneLine(since + 1000, true)}`)
    }, async ({ srv }) => {
      const brings = async (force) => (await srv.syncDelta({ force })).synced > 0
      const seen = [await brings(false)]
      now += 3600_000
      seen.push(await brings(false), await brings(true))
      now += 3600_000
      seen.push(await brings(false))
      now += 25 * 3600_000
      seen.push(await brings(false))
      assert.deepEqual(seen, [true, !syncsOnceADay, true, !syncsOnceADay, true])
    }, { nowFn: () => now, syncsOnceADay })
  }
})

await check('a phone whose sync broke off tries again within the hour', async () => {
  let now = Date.parse('2026-12-25T10:00:00Z')
  await withUpstream((req, res, asked) => {
    const since = sinceOf(req.url)
    res.end(`${epLine(asked.length, since + 1000)}\n${asked.length > 1 ? `${doneLine(since + 1000, false)}\n` : ''}`)
  }, async ({ srv }) => {
    const first = await srv.syncDelta({ force: false })
    assert.deepEqual([first.ok, first.synced], [false, 1])
    now += 3600_000 + 1
    const second = await srv.syncDelta({ force: false })
    assert.deepEqual([second.ok, second.synced], [true, 1])
  }, { nowFn: () => now, syncsOnceADay: true })
})

await check('a phone with nothing left, or with another address, does not wait for the next day to sync', async () => {
  const pages = (req, res) => { // each address has episodes of its own
    const since = sinceOf(req.url)
    const first = req.url.startsWith('/second') ? 100 : req.url.startsWith('/third') ? 200 : 1
    res.end(`${epLine(since / 1000 + first, since + 1000)}\n${doneLine(since + 1000, true)}`)
  }
  const other = http.createServer(pages)
  await new Promise((resolve) => other.listen(0, '127.0.0.1', resolve))
  try {
    await withUpstream(pages, async ({ srv, server }) => {
      const brings = async () => (await srv.syncDelta({ force: false })).synced > 0
      assert.deepEqual([await brings(), await brings()], [true, false])
      for (const [what, change] of [
        ['emptied', () => srv.purgeData()],
        ['another key at the same server', () => srv.setUpstreamUrl(`${server}/second-path`)],
        ['another server', () => srv.setUpstreamUrl(`http://127.0.0.1:${other.address().port}/third-path`)]
      ]) {
        await change()
        assert.deepEqual([await brings(), await brings()], [true, false], what)
      }
    }, { syncsOnceADay: true })
  } finally {
    other.closeAllConnections?.()
    await new Promise((resolve) => other.close(resolve))
  }
})

await check('scrubLocalIndexError strips private URLs and waitForSeed callers never return raw errors', () => {
  const scrubbed = scrubLocalIndexError(new Error('fetch failed for https://user:pw@k9x2m4p8q1r3s5t7.idx.example/secret-token/sources.json?key=abc'))
  assert.equal(/user|pw|secret-token|k9x2m4p8q1|key=abc/.test(scrubbed), false, scrubbed)
  assert.ok(scrubbed.includes('(hidden).idx.example'), scrubbed)
  for (const rel of ['electron/src/main/localIndex/index.js', 'capacitor/src/background/localIndex.js']) {
    const src = fs.readFileSync(path.resolve(import.meta.dirname, '../../../..', rel), 'utf8')
    assert.ok(src.includes('scrubLocalIndexError'), `${rel} must import scrubLocalIndexError`)
    assert.equal(/waitForSeed[\s\S]{0,240}error:\s*String\(err/.test(src), false, `${rel} waitForSeed must not return raw error`)
  }
})

await check('seed snapshot possible rows (reason: name_unconfirmed) surface in sections.possible and never as autoplay', async () => {
  const { openSeedStore, importSeed } = await import('./seedStore.js')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-seed-possible-'))
  try {
    const possibleHash = 'd'.repeat(40)
    const seedBuf = makeSeedTarZst([
      {
        anilistId: 77701,
        episode: 3,
        at: '2026-12-29T12:00:00.000Z',
        rows: [],
        possible: [
          {
            btih: possibleHash,
            name: '[Group] Ambiguous Title - 03 (1080p).mkv',
            group: 'Group',
            seeders: 18,
            size: 900_000_000,
            reason: 'name_unconfirmed'
          }
        ]
      }
    ])
    await importSeed({
      seedUrl: 'http://127.0.0.1:1/seed.tar.zst',
      seedDir: path.join(tmp, 'store'),
      fetchImpl: async () => new Response(seedBuf, { status: 200, headers: { 'content-length': String(seedBuf.length) } })
    })
    const store = openSeedStore(path.join(tmp, 'store'))
    try {
      const payload = store.getRankPayload(77701, 3)
      assert.ok(payload, 'possible-only seed record must return a payload')
      assert.equal(payload.sections.recommended.length, 0)
      assert.equal(payload.sections.possible.length, 1)
      assert.equal(payload.sections.possible[0].hash, possibleHash)
      assert.equal(payload.sections.possible[0].possibleReason, 'name_unconfirmed')
      assert.equal(payload.sections.possible[0].crown, null)
      assert.equal(payload.sections.possible[0].labels.some((l) => l.text === 'Best'), false)
      assert.equal(payload.autoplay, null, 'possible-only releases must never autoplay')
    } finally {
      store.close()
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

await check('a sync state that cannot be read at the start is not written over until it can be', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-lidx-held-'))
  const file = path.join(tmp, 'cache', 'delta-sync-state.json')
  const before = JSON.stringify({ cursorMs: 5, totalSynced: 77 })
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, before)
  const read = fs.readFileSync
  let held = true
  // Held by another program: it can be replaced, but not read.
  fs.readFileSync = (name, ...rest) => { if (held && name === file) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return read(name, ...rest) }
  const port = await freePort()
  const server = createEmbeddedLocalIndexServer({ dataDir: path.join(tmp, 'cache'), seedDir: path.join(tmp, 'seed'), port, autoCatchup: false, autoDeltaSync: false, log: () => {}, fetchImpl: async () => { throw new Error('away') }, upstreamUrl: 'https://index.invalid/path' })
  try {
    await server.start({ port })
    await server.syncDelta({ force: true })
    assert.equal(read(file, 'utf8'), before)
    held = false
    await server.syncDelta({ force: true })
    assert.notEqual(read(file, 'utf8'), before, 'written again once it can be read')
  } finally {
    fs.readFileSync = read
    await server.destroy()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

await check('saved lists nobody asks for make room, but not before it is known who asks', async () => {
  const DAY = 24 * 60 * 60_000
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-local-index-room-'))
  let now = Date.now()
  const o = { dataDir: path.join(tmp, 'cache'), seedDir: path.join(tmp, 'seed'), port: await freePort(), autoCatchup: false, nowFn: () => now, trimEveryMs: 20, diskMb: 0.000001, fetchImpl: async () => { throw new Error('no network in this test') } }
  const fileOf = (id) => path.join(o.dataDir, 'anilist', String(id), '1.rank.json.gz')
  const rounds = () => new Promise((resolve) => setTimeout(resolve, 300))
  const left = () => [1, 2].map((id) => fs.existsSync(fileOf(id)))
  let srv = createEmbeddedLocalIndexServer(o)
  try {
    for (const id of [1, 2]) {
      srv.writeCached(id, 1, { sections: { recommended: [{ hash: String(id) }] } })
      const at = new Date(now - 100 * DAY)
      fs.utimesSync(fileOf(id), at, at)
    }
    const { localUrl } = await srv.start()
    await (await fetch(`${localUrl}/anime/anilist/1/1.rank.json?cachedOnly=1`)).text()
    await rounds()
    assert.deepEqual(left(), [true, true], 'lists from before: the viewer\'s shows are not known yet')
    await srv.destroy()
    now += 15 * DAY
    srv = createEmbeddedLocalIndexServer(o)
    await srv.start()
    await rounds()
    assert.deepEqual(left(), [true, false], 'who asked is remembered over a restart')
    now += 200 * DAY
    await rounds()
    assert.deepEqual(left(), [false, false], 'not asked for in half a year')
  } finally {
    await srv.destroy()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

await check('settings that cannot be read at the start are not written over, the index is not removed, and both count once they can be', async () => {
  const { register } = await import('node:module')
  await import('../../../../scripts/shiro-node-hooks.mjs')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-local-index-held-'))
  const realFetch = globalThis.fetch
  globalThis.fetch = async () => { throw new Error('no network in this test') }
  const handlers = globalThis.__indexHandlers = new Map()
  const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
  const stubs = {
    electron: stub(`export const app = { getPath: () => ${JSON.stringify(tmp)} }; export const ipcMain = { handle: (name, fn) => globalThis.__indexHandlers.set(name, fn), on () {} }`),
    'electron-log': stub('export default { info () {}, warn () {}, error () {} }'),
    '../userDataInit.js': stub('export const isDev = true')
  }
  register(stub(`const stubs = ${JSON.stringify(stubs)}; export async function resolve (name, context, next) { return stubs[name] ? { shortCircuit: true, url: stubs[name] } : next(name, context) }`))
  const dir = path.join(tmp, 'local-index')
  const configFile = path.join(dir, 'config.json')
  const snapshotFile = path.join(dir, 'extension-snapshot.json')
  const seedFile = path.join(dir, 'seed', 'kept.bin')
  const port = await freePort()
  // A folder of its name stands in for a file another program holds.
  for (const held of [configFile, snapshotFile, path.dirname(seedFile)]) fs.mkdirSync(held, { recursive: true })
  fs.writeFileSync(seedFile, 'x'.repeat(100))
  const sender = { isDestroyed: () => false, send () {} }
  const event = { sender, senderFrame: { parent: null } }
  const call = (name, arg) => handlers.get(name)(event, arg)
  let controller
  try {
    const { attachLocalIndex } = await import('./index.js')
    controller = attachLocalIndex({ mainWindow: { isDestroyed: () => false, webContents: sender } })
    assert.ok(fs.existsSync(seedFile), 'the downloaded index stays')
    await call('localIndex:syncExtension', { extensionKey: 'ext', manifest: { id: 'ext', version: '2' }, sourcesUrl: 'https://example.com/sources.json' })
    // What is said again as it is here is no change: these are the defaults, not what the viewer has.
    const { isUnread } = await call('localIndex:configure', { enabled: false, remoteIndexUrl: '', port: 8787, downloadSeed: false })
    assert.equal(isUnread, true)
    assert.deepEqual([fs.readdirSync(configFile), fs.readdirSync(snapshotFile)], [[], []], 'nothing was written')
    for (const held of [configFile, snapshotFile]) fs.rmdirSync(held)
    fs.writeFileSync(configFile, JSON.stringify({ enabled: true, extensionKey: 'ext', port, autoCatchup: false, sourcesUrl: 'https://example.com/old.json', remoteIndexUrl: 'https://index.example.org/key', formerPorts: [8787] }))
    fs.writeFileSync(snapshotFile, JSON.stringify({ extensionKey: 'ext', manifest: { id: 'ext', version: '1' }, code: 'the code' }))
    const { config, isUnread: isStill } = await call('localIndex:getStatus')
    assert.deepEqual([isStill, config.remoteIndexUrl, config.formerPorts], [false, 'https://index.example.org/key', [8787]])
    assert.deepEqual([config.enabled, config.extensionKey, config.port, config.sourcesUrl], [true, 'ext', port, 'https://example.com/sources.json'], 'the file, with what was changed meanwhile')
    await call('localIndex:start')
    const saved = JSON.parse(fs.readFileSync(configFile, 'utf8'))
    assert.deepEqual([saved.enabled, saved.extensionKey, saved.port, saved.sourcesUrl], [true, 'ext', port, 'https://example.com/sources.json'])
    await call('localIndex:syncExtension', { extensionKey: 'ext', manifest: { id: 'ext', version: '3' } })
    assert.equal(JSON.parse(fs.readFileSync(snapshotFile, 'utf8')).manifest.version, '3')
  } finally {
    await controller?.destroy()
    globalThis.fetch = realFetch
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

console.log(`localIndex.selftest: ${passed}/${passed} passed`)
