// TorBox integration selftest:
// - TorBoxClient 2h requestdl cache, concurrent dedup, forceRefresh, invalidation, batching, private bypass
// - RemoteHttpFile + LocalFileServer.exposeMany HTTP 206 Range streaming, seeking, 403 refresh
// - TorBoxClient.downloadFileToDisk parallel Range & single-stream byte integrity + abort cleanup
// - Secret scrubbing & Shiro UI/bridge wiring checks
//
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/torbox-selftest.mjs
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import http from 'node:http'
import { linkSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, existsSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TorBoxClient, extractInfoHashFromText, torboxWritePlaces, TORBOX_DL_URL_TTL_MS } from '../client/lib/torbox.js'
import { LocalFileServer, RemoteHttpFile } from '../client/lib/localFileServer.js'
import { hideSecrets, withoutSecrets, isSecretKey } from '../common/modules/settingsSecrets.js'
import { engineSource } from './sourceOf.mjs'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

function jsonResponse (obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

// 1. Infohash extraction (hex, magnet hex, magnet base32)
const h1 = 'a'.repeat(40)
const h2 = 'b'.repeat(40)
assert.equal(extractInfoHashFromText(h1.toUpperCase()), h1)
assert.equal(extractInfoHashFromText(`magnet:?xt=urn:btih:${h2}&dn=Test`), h2)
assert.equal(extractInfoHashFromText('magnet:?xt=urn:btih:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'), '0'.repeat(40))

// 2. 2-hour requestdl cache, concurrent dedup, forceRefresh, invalidation, key rotation
{
  let now = 1_000_000
  let dlCalls = 0
  const client = new TorBoxClient({
    apiKey: 'tb-secret-key-123456',
    now: () => now,
    fetchImpl: async (url) => {
      if (String(url).includes('/torrents/requestdl')) {
        dlCalls++
        return jsonResponse({ success: true, data: `https://cdn.torbox.example/file?n=${dlCalls}` })
      }
      return jsonResponse({ success: false, detail: 'unexpected' }, 404)
    }
  })

  // 10 concurrent + sequential calls within 2h -> only 1 HTTP request
  const batch = await Promise.all(Array.from({ length: 5 }, () => client.requestDownloadUrl('torrent', 42, 7)))
  assert.equal(dlCalls, 1, 'concurrent requestdl calls share one in-flight request')
  assert.ok(batch.every((u) => u === 'https://cdn.torbox.example/file?n=1'))

  for (let i = 0; i < 5; i++) {
    const u = await client.requestDownloadUrl('torrent', 42, 7)
    assert.equal(u, 'https://cdn.torbox.example/file?n=1')
  }
  assert.equal(dlCalls, 1, 'cached requestdl URL reused within 2h TTL')

  // Advance past 2h TTL -> refreshes once
  now += TORBOX_DL_URL_TTL_MS + 1000
  const u2 = await client.requestDownloadUrl('torrent', 42, 7)
  assert.equal(u2, 'https://cdn.torbox.example/file?n=2')
  assert.equal(dlCalls, 2)

  // forceRefresh bypasses cache
  const u3 = await client.requestDownloadUrl('torrent', 42, 7, { forceRefresh: true })
  assert.equal(u3, 'https://cdn.torbox.example/file?n=3')
  assert.equal(dlCalls, 3)

  // invalidateDownloadUrl + setApiKey clear caches
  client.invalidateDownloadUrl('torrent', 42, 7)
  const u4 = await client.requestDownloadUrl('torrent', 42, 7)
  assert.equal(u4, 'https://cdn.torbox.example/file?n=4')
  client.setApiKey('tb-new-key-999999')
  const u5 = await client.requestDownloadUrl('torrent', 42, 7)
  assert.equal(u5, 'https://cdn.torbox.example/file?n=5')
}

// 3. checkCached batching (>100 hashes split into chunks) + 60s cache + private bypass
{
  const seenCalls = []
  const client = new TorBoxClient({
    apiKey: 'tb-secret-key-123456',
    fetchImpl: async (url) => {
      seenCalls.push(String(url))
      const u = new URL(String(url))
      const list = (u.searchParams.get('hash') || '').split(',').filter(Boolean)
      const data = {}
      for (const h of list) {
        if (h.endsWith('0')) data[h] = { name: 'cached' }
      }
      return jsonResponse({ success: true, data })
    }
  })

  const hashes = Array.from({ length: 120 }, (_, i) => i.toString(16).padStart(40, '0'))
  const first = await client.checkCached(hashes)
  assert.equal(seenCalls.length, 2, '120 hashes split into 2 batches of <=100')
  assert.equal(first[hashes[0]], true)
  assert.equal(first[hashes[16]], true)
  assert.equal(Boolean(first[hashes[1]]), false)

  // Immediate repeat uses 60s cache (0 HTTP calls)
  const second = await client.checkCached(hashes)
  assert.equal(seenCalls.length, 2, 'second checkCached served entirely from 60s cache')
  assert.deepEqual(second, first)

  // Private torrent MUST NEVER touch TorBox API
  const priv = await client.resolveCachedTorrent({ infoHash: hashes[0], isPrivate: true })
  assert.equal(priv, null)
  assert.equal(seenCalls.length, 2, 'private torrent made zero TorBox requests')
}

// 4. resolveCachedTorrent (cache hit -> createtorrent -> mylist, cache miss -> no createtorrent)
{
  let createCalls = 0
  let sent = null
  const client = new TorBoxClient({
    apiKey: 'tb-secret-key-123456',
    fetchImpl: async (url, init) => {
      const s = String(url)
      if (s.includes('/torrents/checkcached')) {
        return jsonResponse({ success: true, data: { [h1]: { name: 'Cached Show' } } })
      }
      if (s.includes('/torrents/createtorrent')) {
        createCalls++
        assert.equal(init?.method, 'POST')
        sent = init.body
        return jsonResponse({ success: true, data: { torrent_id: 901 } })
      }
      if (s.includes('/torrents/mylist')) {
        return jsonResponse({
          success: true,
          data: {
            id: 901,
            name: '[SubsPlease] Show (Batch)',
            size: 2048,
            files: [
              { id: 10, name: 'Show/Ep01.mkv', short_name: 'Ep01.mkv', size: 1024 },
              { id: 11, name: 'Show/Ep02.mkv', short_name: 'Ep02.mkv', size: 1024 }
            ]
          }
        })
      }
      return jsonResponse({ success: false }, 404)
    }
  })

  const miss = await client.resolveCachedTorrent({ infoHash: h2 })
  assert.equal(miss, null)
  assert.equal(createCalls, 0, 'uncached torrent must not call createtorrent')

  const hit = await client.resolveCachedTorrent({ infoHash: h1, magnet: `magnet:?xt=urn:btih:${h1}&tr=https%3A%2F%2Ftracker.example%2FPRIVATE-KEY%2Fannounce`, rawBytes: Buffer.from('announce PRIVATE-KEY') })
  assert.ok(hit)
  assert.equal(sent.get('magnet'), `magnet:?xt=urn:btih:${h1}`, 'only the hash is sent, never a tracker address with its key')
  assert.equal(sent.get('file'), null)
  assert.equal(hit.itemId, 901)
  assert.equal(hit.files.length, 2)
  assert.equal(hit.files[0].name, 'Ep01.mkv')
  assert.equal(createCalls, 1)
}

// 5. RemoteHttpFile + LocalFileServer.exposeMany: HTTP 206 Range streaming, seeking & 403 link refresh
{
  const payloadA = Buffer.alloc(65536)
  const payloadB = Buffer.alloc(32768)
  for (let i = 0; i < payloadA.length; i++) payloadA[i] = i & 0xff
  for (let i = 0; i < payloadB.length; i++) payloadB[i] = (255 - i) & 0xff

  let expiredOnce = false
  let refreshedCount = 0
  const mockFetch = async (url, init = {}) => {
    if (String(url).includes('expired-v1')) {
      expiredOnce = true
      return new Response('Forbidden', { status: 403 })
    }
    const buf = String(url).includes('file-b') ? payloadB : payloadA
    const range = init?.headers?.Range || init?.headers?.range
    if (range) {
      const m = /^bytes=(\d+)-(\d+)$/.exec(range)
      assert.ok(m, `valid Range header: ${range}`)
      const start = Number(m[1])
      const end = Math.min(buf.length - 1, Number(m[2]))
      const slice = buf.subarray(start, end + 1)
      return new Response(slice, {
        status: 206,
        headers: {
          'content-range': `bytes ${start}-${end}/${buf.length}`,
          'content-length': String(slice.length),
          'accept-ranges': 'bytes'
        }
      })
    }
    return new Response(buf, { status: 200, headers: { 'content-length': String(buf.length), 'accept-ranges': 'bytes' } })
  }

  let versionA = 1
  const rfA = new RemoteHttpFile({
    name: 'Ep01.mkv',
    path: 'Show/Ep01.mkv',
    size: payloadA.length,
    resolveUrl: async (force) => {
      if (force) {
        refreshedCount++
        versionA = 2
      }
      return versionA === 1 ? 'https://cdn.example/expired-v1' : 'https://cdn.example/file-a-v2'
    },
    fetchImpl: mockFetch
  })
  const rfB = new RemoteHttpFile({
    name: 'Ep02.mkv',
    path: 'Show/Ep02.mkv',
    size: payloadB.length,
    resolveUrl: async () => 'https://cdn.example/file-b',
    fetchImpl: mockFetch
  })

  const server = new LocalFileServer()
  try {
    const [urlA, urlB] = await server.exposeMany([rfA, rfB])
    assert.ok(urlA.includes('/0/Ep01.mkv'))
    assert.ok(urlB.includes('/1/Ep02.mkv'))

    // Read range in middle of Ep01 -> hits 403 once, refreshes URL, returns exact bytes!
    const res1 = await fetch(urlA, { headers: { Range: 'bytes=1000-2999' } })
    assert.equal(res1.status, 206)
    const got1 = Buffer.from(await res1.arrayBuffer())
    assert.equal(expiredOnce, true)
    assert.equal(refreshedCount, 1)
    assert.deepEqual(got1, payloadA.subarray(1000, 3000))

    // Read suffix range of Ep02
    const res2 = await fetch(urlB, { headers: { Range: 'bytes=-512' } })
    assert.equal(res2.status, 206)
    const got2 = Buffer.from(await res2.arrayBuffer())
    assert.deepEqual(got2, payloadB.subarray(payloadB.length - 512))
  } finally {
    server.close()
  }
}

// 6. downloadFileToDisk: parallel 4-stream Range download & single-stream fallback byte integrity
{
  const dir = mkdtempSync(join(tmpdir(), 'shiro-torbox-dl-'))
  try {
    // 18 MB buffer (> 16 MB threshold to trigger parallel 4-stream Range downloader)
    const big = Buffer.alloc(18 * 1024 * 1024)
    for (let i = 0; i < big.length; i += 4096) big.writeUInt32BE(i, i)
    let rangeReqs = 0
    const dlClient = new TorBoxClient({
      apiKey: 'tb-secret-key-123456',
      fetchImpl: async (_url, init = {}) => {
        if (init.method === 'HEAD') {
          return new Response(null, {
            status: 200,
            headers: { 'content-length': String(big.length), 'accept-ranges': 'bytes' }
          })
        }
        const range = init?.headers?.Range
        const m = /^bytes=(\d+)-(\d+)$/.exec(String(range || ''))
        if (m) {
          if (Number(m[2]) - Number(m[1]) >= 1024 * 1024) rangeReqs++ // not the few looks at it once it is there
          const s = Number(m[1])
          const e = Math.min(big.length - 1, Number(m[2]))
          const slice = big.subarray(s, e + 1)
          return new Response(slice, {
            status: 206,
            headers: { 'content-range': `bytes ${s}-${e}/${big.length}`, 'content-length': String(slice.length) }
          })
        }
        return new Response(big, { status: 200, headers: { 'content-length': String(big.length) } })
      }
    })

    const outBig = join(dir, 'Show', 'Ep01.mkv')
    const progressEvents = []
    await dlClient.downloadFileToDisk({
      getUrl: async () => 'https://cdn.torbox.example/big.mkv',
      destPath: outBig,
      totalSize: big.length,
      streams: 4,
      onProgress: (p) => progressEvents.push(p)
    })
    assert.equal(rangeReqs, 4, 'used 4 parallel Range streams')
    assert.equal(existsSync(`${outBig}.shiro-tb.part`), false, 'part file atomically renamed')
    const writtenBig = readFileSync(outBig)
    assert.equal(writtenBig.length, big.length)
    assert.equal(Buffer.compare(writtenBig, big), 0, 'parallel downloaded file matches byte-for-byte')
    assert.ok(progressEvents.length >= 1)

    // Small file single-stream path
    const small = Buffer.from('hello-torbox-single-stream')
    const smallClient = new TorBoxClient({
      apiKey: 'tb-secret-key-123456',
      fetchImpl: async () => new Response(small, { status: 200, headers: { 'content-length': String(small.length) } })
    })
    const outSmall = join(dir, 'small.ass')
    await smallClient.downloadFileToDisk({
      getUrl: async () => 'https://cdn.torbox.example/small.ass',
      destPath: outSmall,
      totalSize: small.length,
      streams: 1
    })
    assert.deepEqual(readFileSync(outSmall), small)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// 7. Strict Window.fetch receiver check (prevents Chromium "Illegal invocation" in Electron background window)
{
  const strictClient = new TorBoxClient({
    apiKey: 'tb-secret-key-123456',
    fetchImpl: async function strictWindowFetch () {
      if (this !== undefined && this !== globalThis) {
        throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation")
      }
      return new Response(JSON.stringify({ success: true, data: { plan: 2, is_subscribed: true } }), { status: 200 })
    }
  })
  const info = await strictClient.getUserInfo()
  assert.equal(info.ok, true, 'fetchImpl must not bind TorBoxClient as receiver (Window.fetch Illegal invocation guard)')
  assert.equal(info.planLabel, 'Pro')
}

// 8. Secret protection & wiring checks
assert.equal(isSecretKey('torboxApiKey'), true, 'torboxApiKey recognized as secret')
assert.equal(hideSecrets({ torboxApiKey: 'SECRET-TB-KEY', torboxEnabled: true }).torboxApiKey, '(hidden)')
assert.equal('torboxApiKey' in withoutSecrets({ torboxApiKey: 'SECRET-TB-KEY', torboxEnabled: true }), false)

const workerSrc = engineSource()
assert.match(workerSrc, /torboxApiKey:\s*'\(hidden\)'/, 'webtorrent.js scrubs torboxApiKey in constructor debug log')
assert.match(workerSrc, /case 'torbox_check_cached':/, 'webtorrent.js handles torbox_check_cached')
assert.match(workerSrc, /case 'torbox_test_key':/, 'webtorrent.js handles torbox_test_key')
assert.match(workerSrc, /tryOpenTorboxStream/, 'webtorrent.js wires instant playback fast-path')
assert.match(workerSrc, /tryStageTorboxDownload/, 'webtorrent.js wires fast download stage path')

const utilSrc = read('common/modules/util.js')
assert.match(utilSrc, /torboxApiKey:\s*''/, 'util.js defaults include torboxApiKey')
assert.match(utilSrc, /torboxEnabled:\s*true/, 'util.js defaults include torboxEnabled')
assert.match(utilSrc, /nyaa\.tracker\.wf:7777\/announce/, 'util.js default trackers include nyaa tracker')

const clientTabSrc = read('common/routes/settings/tabs/ClientTab.svelte')
assert.match(clientTabSrc, /TorBox API key/, 'ClientTab exposes TorBox API key setting')
assert.match(clientTabSrc, /handleTestTorboxKey/, 'ClientTab exposes Test key button')

const cardSrc = read('common/modals/torrent/components/TorrentCard.svelte')
assert.match(cardSrc, /export let torboxCached = false/, 'TorrentCard accepts torboxCached prop')
assert.match(cardSrc, /⚡ Instant/, 'TorrentCard renders Instant badge')

const searchSrc = read('common/modals/torrent/components/ReleaseSearch.svelte')
assert.match(searchSrc, /torboxCheckCached/, 'ReleaseSearch batch-checks TorBox cache')

const playerSrc = read('common/routes/player/PlayerPage.svelte')
assert.match(playerSrc, /file\.torboxStream/, 'PlayerPage marks torboxStream buffer ready immediately')

// A file that appears while the download runs is kept, and two downloads never write one file.
{
  const dir = mkdtempSync(join(tmpdir(), 'shiro-torbox-race-'))
  try {
    const destPath = join(dir, 'Ep01.mkv')
    let letGo
    const held = new Promise((resolve) => { letGo = resolve })
    const client = new TorBoxClient({ apiKey: 'tb-secret-key-123456', fetchImpl: async () => { await held; return new Response('from torbox', { headers: { 'content-length': '11' } }) } })
    const patience = { retryMs: 1, stallMs: 60 }
    const cut = new TorBoxClient({ apiKey: 'tb-secret-key-123456', patience, fetchImpl: async () => new Response(new ReadableStream({ start (c) { c.enqueue(new Uint8Array(2)); c.close() } })) })
    await assert.rejects(cut.downloadFileToDisk({ getUrl: async () => 'https://cdn.example/f', destPath: join(dir, 'cut.mkv'), totalSize: 1000, streams: 1 }), /ended early/)
    const longer = new TorBoxClient({ apiKey: 'tb-secret-key-123456', patience, fetchImpl: async () => new Response(new ReadableStream({ start (c) { c.enqueue(new Uint8Array(600)); c.close() } }), { headers: { 'content-length': '1000' } }) })
    await assert.rejects(longer.downloadFileToDisk({ getUrl: async () => 'https://cdn.example/f', destPath: join(dir, 'cut.mkv'), totalSize: 995, streams: 1 }), /ended early/)
    await assert.rejects(longer.downloadFileToDisk({ getUrl: async () => 'https://cdn.example/f', destPath: join(dir, 'cut.mkv'), totalSize: 500, streams: 1 }), /bytes for a file of/)
    for (const [streams, totalSize] of [[1, 300], [8, 300], [1, 0]]) {
      const page = new TorBoxClient({ apiKey: 'tb-secret-key-123456', fetchImpl: async (_url, init = {}) => new Response(init.method === 'HEAD' ? null : '<html>come back later</html>', { headers: { 'content-type': 'text/html; charset=utf-8' } }) })
      await assert.rejects(page.downloadFileToDisk({ getUrl: async () => 'https://cdn.example/f', destPath: join(dir, 'cut.ass'), totalSize, streams }), /a page in place/)
    }
    for (const [name, type, body] of [['cut.mkv', 'application/json', '{"success":false}'], ['cut.srt', 'application/problem+json', '{}']]) {
      const message = new TorBoxClient({ apiKey: 'tb-secret-key-123456', fetchImpl: async () => new Response(body, { headers: { 'content-type': type } }) })
      await assert.rejects(message.downloadFileToDisk({ getUrl: async () => 'https://cdn.example/f', destPath: join(dir, name), totalSize: 0, streams: 1 }), /a page in place/)
    }
    // A part whose connection is lost goes on from where it was, but not for ever.
    for (const [losses, isDone, isRefused] of [[1, true], [30, true], [2, true, true], [Infinity, false, true]]) {
      const data = Buffer.alloc(17_000_000).map((_, i) => i % 251)
      let left = losses
      // What is to end well has all the time a busy machine may need.
      const flaky = new TorBoxClient({ apiKey: 'tb-secret-key-123456', patience: isDone ? { retryMs: 1, stallMs: 20_000 } : patience, fetchImpl: async (_url, init = {}) => {
        const [, from, to] = /bytes=(\d+)-(\d+)/.exec(init.headers?.Range || '') || []
        if (from === undefined) return new Response(null, { headers: { 'content-length': String(data.length), 'accept-ranges': 'bytes' } })
        const part = data.subarray(Number(from), Number(to) + 1)
        if (left-- <= 0) return new Response(part, { status: 206 })
        if (isRefused && left % 2) throw new TypeError('fetch failed')
        if (isRefused) return new Response('busy', { status: 503 })
        let sent = false
        return new Response(new ReadableStream({ pull (c) { if (sent) c.error(new TypeError('terminated')); else { sent = true; c.enqueue(new Uint8Array(part.subarray(0, 100_000))) } } }), { status: 206 })
      } })
      const destPath = join(dir, 'flaky.mkv')
      const get = flaky.downloadFileToDisk({ getUrl: async () => 'https://cdn.example/f', destPath, totalSize: data.length, streams: 8 })
      if (isDone) { await get; assert.ok(readFileSync(destPath).equals(data)); rmSync(destPath) } else await assert.rejects(get, /ended early/)
    }
    // One part or several, with or without a word about its size, by a real server: whatever is lost on the way, the file is whole.
    {
      const data = Buffer.alloc(17_500_000).map((_, i) => (i * 7) % 253)
      let answer = null
      let atWork = 0
      const host = http.createServer((req, res) => { atWork++; res.on('close', () => atWork--); answer(req, res, req.method === 'HEAD' ? null : /bytes=(\d+)-(\d*)/.exec(req.headers.range || '')) })
      await new Promise((resolve) => host.listen(0, '127.0.0.1', resolve))
      const url = `http://127.0.0.1:${host.address().port}/f`
      const send = (res, part, { headers = {}, status = 200, cutAt = Infinity } = {}) => {
        res.writeHead(status, { 'content-length': part.length, ...headers })
        if (cutAt >= part.length) return res.end(part)
        res.write(part.subarray(0, cutAt), () => setTimeout(() => res.destroy(), 5))
      }
      const partOf = (range, size = data.length) => { const from = Number(range[1]); const to = range[2] ? Number(range[2]) : size - 1; return { part: data.subarray(from, to + 1), headers: { 'content-range': `bytes ${from}-${to}/${size}` } } }
      const get = (name, { totalSize = data.length, streams = 8, patience: own = { retryMs: 5, stallMs: 1500 }, signal = undefined, getUrl = async () => url } = {}) => new TorBoxClient({ apiKey: 'tb-secret-key-123456', patience: own }).downloadFileToDisk({ getUrl, destPath: join(dir, name), totalSize, streams, signal })
      const isWholeAt = (name) => readFileSync(join(dir, name)).equals(data)
      try {
        let cuts = 0
        const flaky = (head) => (req, res, range) => {
          if (req.method === 'HEAD') return head(res)
          const cutAt = cuts++ < 12 ? 700_000 : Infinity
          if (!range) return send(res, data, { cutAt })
          const { part, headers } = partOf(range)
          send(res, part, { status: 206, headers, cutAt })
        }
        const heads = { parts: (res) => { res.writeHead(200, { 'content-length': data.length, 'accept-ranges': 'bytes' }); res.end() }, 'no-head': (res) => { res.writeHead(503); res.end() }, 'no-ranges': (res) => { res.writeHead(200, { 'content-length': data.length }); res.end() } }
        for (const [name, head] of Object.entries(heads)) {
          cuts = 0
          answer = flaky(head)
          await get(name)
          assert.ok(cuts > 12 && isWholeAt(name), name)
        }
        // Lost on the way, and then it sends something else and says how much: a message, or a file of about that size.
        for (const [name, totalSize, told] of [['message', 0, 12], ['another', 50_000, 49_800], ['message-parts', data.length, 12]]) {
          let gets = 0
          const first = totalSize > 60_000 ? data : data.subarray(0, 50_000)
          answer = (req, res) => {
            if (req.method === 'HEAD') { res.writeHead(503); return res.end() }
            if (!gets++) return send(res, first, { cutAt: 10_000 })
            res.writeHead(200, { 'content-type': 'text/plain', 'content-length': told })
            res.end(Buffer.alloc(told, 'x'))
          }
          await assert.rejects(get(name, { totalSize, streams: 1 }), undefined, name)
          assert.equal(existsSync(join(dir, name)), false, name)
        }
        // It goes over to another file of the same size on the way: the sum TorBox tells of the file shows it.
        {
          const md5 = createHash('md5').update(data).digest('hex')
          const another = Buffer.alloc(data.length, 9)
          let asked = 0
          const client = new TorBoxClient({ apiKey: 'tb-secret-key-123456', patience: { retryMs: 5, stallMs: 1500 } })
          const load = (name, sum) => client.downloadFileToDisk({ getUrl: async () => url, destPath: join(dir, name), totalSize: data.length, md5: sum, streams: 8 })
          const serve = (whichOf) => (req, res) => {
            const range = /bytes=(\d+)-(\d+)/.exec(req.headers.range || '')
            if (!range) { res.writeHead(200, { 'content-length': data.length, 'accept-ranges': 'bytes' }); return res.end() }
            send(res, whichOf(asked++).subarray(Number(range[1]), Number(range[2]) + 1), { status: 206 })
          }
          answer = serve((n) => (n < 4 ? data : another))
          await assert.rejects(load('swapped', md5), /another file/)
          assert.deepEqual([existsSync(join(dir, 'swapped')), existsSync(join(dir, 'swapped.shiro-tb.part'))], [false, false])
          // Its size stands only in the answer to HEAD: that is still known when it has to come a second time.
          for (const [name, whole, listed] of [['told-by-head', data.subarray(0, 50_000), 0], ['told-by-head-large', data, data.length]]) {
            const other = new TorBoxClient({ apiKey: 'tb-secret-key-123456', patience: { retryMs: 5, stallMs: 1500 } })
            answer = (req, res) => { res.writeHead(200, req.method === 'HEAD' ? { 'content-length': whole.length, 'accept-ranges': 'bytes' } : {}); res.end(req.method === 'HEAD' ? '' : whole) }
            await other.downloadFileToDisk({ getUrl: async () => url, destPath: join(dir, name), totalSize: listed, md5: 'f'.repeat(32), streams: 8 })
            assert.ok(readFileSync(join(dir, name)).equals(whole), name)
          }
          // Without a sum the server's own bytes tell: replaced for good on the way, it is loaded once more and is the new one.
          asked = 0
          answer = serve((n) => (n < 4 ? data : another))
          await load('swapped-without-sum')
          assert.ok(readFileSync(join(dir, 'swapped-without-sum')).equals(another))
          // Two servers that each have another one never give a file that is of both.
          asked = 0
          answer = serve((n) => (n % 16 < 8 && n % 2 ? another : data)) // of 16 requests 8 are the parts and 8 the looks at them
          await assert.rejects(load('two-servers'), /another file/)
          assert.deepEqual([existsSync(join(dir, 'two-servers')), existsSync(join(dir, 'two-servers.shiro-tb.part'))], [false, false])
          // In one part, which was cut and goes on in the other file.
          {
            let gets = 0
            const one = data.subarray(0, 900_000)
            const two = Buffer.alloc(one.length, 9)
            answer = (req, res, range) => {
              if (req.method === 'HEAD') { res.writeHead(200, { 'content-length': one.length }); return res.end() }
              const whole = gets++ ? two : one
              if (!range) return send(res, whole, { cutAt: gets === 1 ? 300_000 : Infinity })
              send(res, whole.subarray(Number(range[1]), range[2] ? Number(range[2]) + 1 : undefined), { status: 206 })
            }
            await get('one-part', { totalSize: one.length, streams: 1 })
            assert.ok(readFileSync(join(dir, 'one-part')).equals(two))
          }
          // The same file all along is loaded once, also when the server does not answer that.
          for (const isAnswered of [true, false]) {
            asked = 0
            let extra = 0
            const plain = serve(() => data)
            answer = (req, res, range) => { if (range && asked >= 8) { extra++; if (!isAnswered) { res.writeHead(503); return res.end() } } plain(req, res) }
            await load(`never-swapped-${isAnswered}`)
            assert.deepEqual([isWholeAt(`never-swapped-${isAnswered}`), extra], [true, 8])
          }
          asked = 0
          answer = serve((n) => (n === 3 ? another : data))
          await load('swapped-for-once', md5.toUpperCase())
          assert.deepEqual([isWholeAt('swapped-for-once'), asked], [true, 16])
          // The same file each time is the one there is: then the sum is wrong. That says nothing of the next one.
          const times = async (name, sum) => { asked = 0; await load(name, sum); assert.ok(isWholeAt(name), name); return asked / 8 }
          answer = serve(() => data)
          const wrong = (n) => String(n).repeat(32)
          assert.deepEqual([await times('wrong-1', wrong(1)), await times('wrong-1-again', wrong(1)), client.isSumWrong(wrong(1)), client.isSumWrong(md5)], [2, 1, true, false])
          asked = 0
          answer = serve((n) => (n < 4 ? data : another))
          await assert.rejects(load('swapped-after-a-wrong-sum', md5), /another file/)
          // A link that ran out is not asked again when the file is loaded once more.
          let old = 0
          answer = (req, res) => { if (req.url.includes('fresh')) return send(res, data); old++; res.writeHead(403); res.end() }
          await new TorBoxClient({ apiKey: 'tb-secret-key-123456', patience: { retryMs: 5, stallMs: 1500 } }).downloadFileToDisk({ getUrl: async (isNew) => (isNew ? `${url}?fresh` : url), destPath: join(dir, 'ran-out'), totalSize: data.length, md5: wrong(7), streams: 1 })
          assert.deepEqual([old, isWholeAt('ran-out')], [1, true])
          // After a restart nothing is known of that sum. What lies there is held against what the server sends.
          const again = new TorBoxClient({ apiKey: 'tb-secret-key-123456', patience: { retryMs: 5, stallMs: 1500 } })
          const inPlace = (name) => again.checkInPlace({ getUrl: async () => url, destPath: join(dir, name), totalSize: data.length, md5: wrong(1) })
          writeFileSync(join(dir, 'other-in-place'), another)
          answer = serve(() => data)
          await inPlace('wrong-1')
          await assert.rejects(inPlace('other-in-place'), /taken/)
          writeFileSync(join(dir, 'chapters.json'), data)
          answer = (req, res) => { res.setHeader('content-type', 'application/json'); serve(() => data)(req, res) }
          await inPlace('chapters.json') // no page in place of the file: it is one
          answer = serve(() => data)
          // Two at once do not take each other's copy away: the second comes when that of the first is there.
          const first = inPlace('wrong-1')
          const isCopied = () => existsSync(join(dir, 'wrong-1.shiro-tb.again'))
          for (const end = Date.now() + 30_000; Date.now() < end && !isCopied();) await new Promise((resolve) => setImmediate(resolve))
          assert.ok(isCopied())
          await assert.rejects(inPlace('wrong-1'), /writing this file/)
          await first
          assert.deepEqual([isWholeAt('wrong-1'), readFileSync(join(dir, 'other-in-place')).equals(another), readdirSync(dir).filter((name) => name.includes('.shiro-tb.'))], [true, true, []])
          // When none of them is right no more files are loaded twice, until one is right again.
          answer = serve(() => data)
          assert.deepEqual([await times('wrong-2', wrong(2)), await times('wrong-3', wrong(3)), await times('wrong-4', wrong(4)), Number(client.isSumWrong(md5)), await times('right', md5), await times('wrong-5', wrong(5))], [2, 2, 1, 0, 1, 2])
        }
        // An answer that is of no use is let go before the pause, not after it.
        {
          let closedAfter = Infinity
          let asked = 0
          answer = (req, res) => {
            if (req.method === 'HEAD') { res.writeHead(503); return res.end() }
            if (asked++) return send(res, data.subarray(0, 50_000))
            const from = Date.now()
            res.on('close', () => { closedAfter = Date.now() - from })
            res.writeHead(503)
            res.write('busy')
          }
          await get('let-go', { totalSize: 50_000, streams: 1, patience: { retryMs: 3000, stallMs: 20_000 } })
          assert.ok(closedAfter < 2500, `${closedAfter} ms`)
        }
        // One that says it sends parts and sends all of it each time.
        answer = (req, res) => { res.writeHead(200, { 'content-length': data.length, 'accept-ranges': 'bytes' }); res.end(req.method === 'HEAD' ? '' : data) }
        assert.equal((await get('no-parts-after-all')).bytes, data.length)
        assert.ok(isWholeAt('no-parts-after-all'))
        // A server that knows no parts starts from the beginning.
        cuts = 0
        answer = (req, res) => send(res, data, { cutAt: req.method !== 'HEAD' && cuts++ < 2 ? 5_000_000 : Infinity })
        assert.equal((await get('again', { streams: 1, totalSize: 0 })).bytes, data.length)
        assert.ok(isWholeAt('again'))
        // Away for longer than a few tries, and a connection that dies without a word.
        let back = Date.now() + 700
        answer = (req, res, range) => {
          if (req.method === 'HEAD') return heads.parts(res)
          const { part, headers } = partOf(range)
          if (Date.now() > back) return send(res, part, { status: 206, headers })
          if (part.length % 2) return res.destroy()
          res.writeHead(206, { ...headers, 'content-length': part.length })
          res.write(part.subarray(0, 1000)) // and nothing more
        }
        await get('away', { patience: { retryMs: 5, silenceMs: 200, stallMs: 5000 } })
        assert.ok(isWholeAt('away'))
        // One that says nothing when asked for the size only.
        answer = (req, res, range) => { if (req.method !== 'HEAD') send(res, range ? partOf(range).part : data, range ? { status: 206, headers: partOf(range).headers } : {}) }
        await get('silent-head', { patience: { headMs: 100, retryMs: 5, stallMs: 1500 } })
        assert.ok(isWholeAt('silent-head'))
        // From the start again, slowly: what was there before is no gain, but it is no silence either.
        cuts = 0
        answer = (req, res) => {
          if (cuts++ < 1) return send(res, data, { cutAt: 15_000_000 })
          res.writeHead(200, { 'content-length': data.length })
          let at = 0
          const more = () => { if (at >= data.length) return res.end(); res.write(data.subarray(at, at += 1_000_000)); setTimeout(more, 40) }
          more()
        }
        await get('slow-again', { streams: 1, patience: { retryMs: 5, silenceMs: 5000, stallMs: 300 } }) // a busy machine can be quiet for a while itself
        assert.deepEqual([cuts, isWholeAt('slow-again')], [2, true])
        // The list a little off, no answer about the size, and a connection lost: the first answer told the size.
        cuts = 0
        answer = flaky(heads['no-head'])
        await get('list-off', { totalSize: data.length - 3000 })
        assert.ok(cuts > 12 && isWholeAt('list-off'))
        // No word about the size: the file ends where its server ends it, not where the list says. Also after a lost connection.
        for (const [name, off, cutAt, headers] of [['untold-less', -3, Infinity], ['untold-more', 3, Infinity], ['untold-cut', -3, 5_000_000], ['untold-cut-more', 3, 5_000_000], ['untold-at-end', 3, data.length], ['untold-bare', -3, 5_000_000, 'none']]) {
          let asked = 0
          answer = (req, res, range) => {
            if (req.method === 'HEAD') { res.writeHead(200, { 'accept-ranges': 'bytes' }); return res.end() }
            if (range) {
              if (Number(range[1]) >= data.length) { res.writeHead(416); return res.end() }
              const { part, headers: told } = partOf(range)
              res.writeHead(206, headers === 'none' ? {} : told)
              return res.end(part)
            }
            res.writeHead(200)
            res.write(data.subarray(0, cutAt), () => { if (asked++ || cutAt === Infinity) res.end(); else setTimeout(() => res.destroy(), 20) })
          }
          const { bytes } = await get(name, { totalSize: data.length + off })
          assert.deepEqual([bytes, isWholeAt(name)], [data.length, true], name)
        }
        // The size is known from before, the answer says nothing of it and ends too early, as if it were whole.
        const small = data.subarray(0, 300_000)
        for (const totalSize of [small.length, 0]) {
          for (const early of [298_500, 90_000]) {
            let gets = 0
            answer = (req, res, range) => {
              if (req.method === 'HEAD') { res.writeHead(200, { 'content-length': small.length }); return res.end() }
              if (range) { const from = Number(range[1]); res.writeHead(206, { 'content-range': `bytes ${from}-${small.length - 1}/${small.length}` }); return res.end(small.subarray(from)) }
              gets++
              res.writeHead(200)
              res.end(small.subarray(0, early))
            }
            const name = `early-${early}-${totalSize}`
            await get(name, { totalSize })
            assert.deepEqual([gets, readFileSync(join(dir, name)).equals(small)], [1, true], name)
          }
        }
        // Nobody says the size, and it ends within a hundredth of what the list has, as if that were all.
        answer = (req, res, range) => {
          if (req.method === 'HEAD') { res.writeHead(200); return res.end() }
          const from = range ? Number(range[1]) : 0
          if (from >= small.length) { res.writeHead(416); return res.end() }
          res.writeHead(range ? 206 : 200)
          res.end(small.subarray(from, range ? undefined : 298_500))
        }
        await get('near-end', { totalSize: 300_900 })
        assert.ok(readFileSync(join(dir, 'near-end')).equals(small))
        // A small file, further off from the list.
        answer = (req, res, range) => { res.writeHead(range ? 416 : 200); res.end(range || req.method === 'HEAD' ? '' : small.subarray(0, 2100)) }
        assert.equal((await get('small-untold', { totalSize: 2000 })).bytes, 2100)
        // Asked for more it says that there is nothing at all by now.
        answer = (req, res, range) => { res.writeHead(range ? 416 : 200, range ? { 'content-range': 'bytes */0' } : {}); res.end(range || req.method === 'HEAD' ? '' : small.subarray(0, 2100)) }
        await assert.rejects(get('gone', { totalSize: 2000, patience: { retryMs: 5, stallMs: 100 } }), /ended early|another part/)
        // Asked for more it sends all of it again, and this time says how much that is; or a page.
        for (const isPage of [false, true]) {
          let gets = 0
          answer = (req, res) => {
            if (req.method === 'HEAD') { res.writeHead(200); return res.end() }
            if (!gets++) { res.writeHead(200); return res.end(small.subarray(0, 298_500)) }
            res.writeHead(200, isPage ? { 'content-type': 'text/html' } : { 'content-length': small.length })
            res.end(isPage ? '<p>later</p>' : small)
          }
          const name = `all-again-${isPage}`
          if (isPage) await assert.rejects(get(name, { totalSize: small.length }), /a page in place/)
          else { await get(name, { totalSize: small.length }); assert.ok(readFileSync(join(dir, name)).equals(small)) }
        }
        // Cut, and all of it again from the start: shorter than what is there of the first time.
        {
          let gets = 0
          answer = (req, res) => {
            res.writeHead(200, gets && req.method !== 'HEAD' ? { 'content-length': 298_500 } : {})
            if (req.method === 'HEAD') return res.end()
            if (gets++) return res.end(small.subarray(0, 298_500))
            res.write(data.subarray(0, 299_900), () => setTimeout(() => res.destroy(), 20))
          }
          assert.equal((await get('shorter', { totalSize: small.length })).bytes, 298_500)
        }
        // One that goes on and on is not written to the end.
        let sent = 0
        answer = (req, res) => {
          res.writeHead(200)
          if (req.method === 'HEAD') return res.end()
          const more = () => { while (!res.destroyed && sent < 60_000_000 && res.write(small)) sent += small.length; if (res.destroyed || sent >= 60_000_000) res.end(); else { sent += small.length; res.once('drain', more) } }
          more()
        }
        await assert.rejects(get('endless', { totalSize: 10_000 }), /More than/)
        assert.ok(sent < 30_000_000, `${sent} bytes`)
        // Nor can it be asked for more: then that is all.
        let gets = 0
        answer = (req, res) => { if (req.method !== 'HEAD') gets++; res.writeHead(200); res.end(req.method === 'HEAD' ? '' : small) }
        await get('no-parts', { totalSize: small.length })
        // One that knows no parts and stops early now and then: two that end in one place are the file.
        for (const [name, lengths, isWhole] of [['early-once', [298_500, 300_000, 300_000], true], ['early-always', [298_500, 299_000, 298_600, 299_100, 298_700, 299_200], false]]) {
          let n = 0
          const before = answer
          answer = (req, res) => { res.writeHead(200); res.end(req.method === 'HEAD' ? '' : small.subarray(0, lengths[n++])) }
          if (isWhole) { await get(name, { totalSize: small.length }); assert.ok(readFileSync(join(dir, name)).equals(small)) } else await assert.rejects(get(name, { totalSize: small.length }), /somewhere else each time/)
          answer = before
        }
        assert.deepEqual([gets, readFileSync(join(dir, 'no-parts')).equals(small)], [2, true])
        answer = (req, res) => { res.writeHead(200); res.end(req.method === 'HEAD' ? '' : small) }
        await assert.rejects(get('unknown', { totalSize: 0 }), /how large/)
        answer = (req, res) => { res.writeHead(200, { 'content-length': 2060 }); res.end(req.method === 'HEAD' ? '' : small.subarray(0, 2060)) }
        assert.equal((await get('small-off', { totalSize: 2000 })).bytes, 2060, 'a small file can be further off')
        // Nothing at all comes: before the first byte that is given up sooner, as it may be there another way.
        answer = (req, res) => { if (req.method === 'HEAD') heads.parts(res) }
        const since = Date.now()
        await assert.rejects(get('never', { patience: { retryMs: 5, startMs: 300, silenceMs: 5000, stallMs: 5000 } }), /ended early/)
        assert.ok(Date.now() - since < 2500)
        // The computer slept for an hour, and the connections did not outlive it.
        {
          const realNow = Date.now
          let slept = 0
          let cutOnce = 8
          answer = (req, res, range) => {
            if (req.method === 'HEAD') return heads.parts(res)
            const { part, headers } = partOf(range)
            if (cutOnce-- > 0) { res.writeHead(206, { ...headers, 'content-length': part.length }); return res.write(part.subarray(0, 1000), () => setTimeout(() => { slept = 3600_000; res.destroy() }, 60)) }
            send(res, part, { status: 206, headers })
          }
          Date.now = () => realNow() + slept
          try { await get('slept', { patience: { retryMs: 5, stallMs: 5000 } }) } finally { Date.now = realNow }
          assert.ok(isWholeAt('slept'))
        }
        // An empty file, as some releases have beside the film.
        answer = (req, res) => { res.writeHead(200, { 'content-length': 0 }); res.end() }
        assert.deepEqual([(await get('empty', { totalSize: 0 })).bytes, readFileSync(join(dir, 'empty')).length], [0, 0])
        // Empty is only what never had anything in it, and a page is a page without a word on it as well.
        let turn = 0
        answer = (req, res) => {
          if (req.method === 'HEAD') { res.writeHead(200); return res.end() }
          if (turn++) { res.writeHead(200, { 'content-length': 0 }); return res.end() }
          res.writeHead(200)
          res.write(data.subarray(0, 500), () => setTimeout(() => res.destroy(), 20))
        }
        await assert.rejects(get('cut-then-empty', { totalSize: 0 }), /how large|ended early/)
        turn = 0
        answer = (req, res) => { if (req.method === 'HEAD' || turn++) return send(res, small); res.writeHead(200, { 'content-length': 0 }); res.end() }
        for (const streams of [1, 8]) { turn = 0; await get(`empty-once-${streams}`, { totalSize: 0, streams }); assert.ok(readFileSync(join(dir, `empty-once-${streams}`)).equals(small)) }
        answer = (req, res) => { res.writeHead(200, { 'content-type': 'text/html', 'content-length': 0 }); res.end() }
        await assert.rejects(get('empty-page', { totalSize: 0, streams: 1 }), /a page in place/)
        // One of several parts that gets all of a file, but of another one.
        answer = (req, res, range) => {
          if (req.method === 'HEAD') return heads.parts(res)
          if (!Number(range[1])) return send(res, Buffer.alloc(data.length + 1000))
          send(res, partOf(range).part, { status: 206 })
        }
        await assert.rejects(get('other-first'), /another file/)
        // Links that have run out: the parts share one new link, and one that stays refused is not asked for on and on.
        let links = 0
        answer = (req, res, range) => {
          if (req.method === 'HEAD') return heads.parts(res)
          if (!req.url.endsWith('?new')) { res.writeHead(403); return res.end() }
          const { part, headers } = partOf(range)
          send(res, part, { status: 206, headers })
        }
        await get('links', { getUrl: async (isNew) => { if (isNew) links++; return isNew ? `${url}?new` : url } })
        assert.deepEqual([links, isWholeAt('links')], [1, true])
        await assert.rejects(get('refused', { getUrl: async () => url }), /403/)
        // What is not the part asked for ends it at once, and nothing is left open.
        for (const [name, wrong] of Object.entries({
          'other-part': (res, range) => { const { part } = partOf(range); send(res, part, { status: 206, headers: { 'content-range': `bytes 0-${part.length - 1}/${data.length}` } }) },
          'other-file': (res, range) => { const { part, headers } = partOf(range); send(res, part, { status: 206, headers: { 'content-range': headers['content-range'].replace(/\d+$/, '99') } }) },
          gone: (res) => { res.writeHead(404); res.end() },
          page: (res, range) => { const { part, headers } = partOf(range); send(res, part, { status: 206, headers: { ...headers, 'content-type': 'text/html' } }) }
        })) {
          answer = (req, res, range) => {
            if (req.method === 'HEAD') return heads.parts(res)
            if (Number(range[1])) return wrong(res, range)
            res.writeHead(206, { 'content-length': 1e6 })
            res.write('x') // and it stays open
          }
          const from = Date.now()
          await assert.rejects(get(name), /another part|404|a page in place/)
          assert.ok(Date.now() - from < 1000, name)
          assert.equal(existsSync(join(dir, `${name}.shiro-tb.part`)), false)
          for (let i = 0; i < 50 && atWork; i++) await new Promise((resolve) => setTimeout(resolve, 20))
          assert.equal(atWork, 0, `${name}: the other parts are not left open`)
        }
        // Stopped by the viewer in the middle of a pause.
        answer = (req, res) => { if (req.method === 'HEAD') return heads.parts(res); res.writeHead(503); res.end() }
        const stop = new AbortController()
        setTimeout(() => stop.abort(), 100)
        const from = Date.now()
        await assert.rejects(get('stopped', { signal: stop.signal, patience: { retryMs: 5000 } }), /abort/i)
        assert.ok(Date.now() - from < 2000)
      } finally {
        host.closeAllConnections()
        await new Promise((resolve) => host.close(resolve))
      }
    }
    // The unfinished file of an earlier time, left as a second name of the film that was finished then and has been moved since.
    {
      const film = Buffer.alloc(50_000, 9)
      writeFileSync(join(dir, 'moved.mkv'), film)
      linkSync(join(dir, 'moved.mkv'), join(dir, 'again.mkv.shiro-tb.part'))
      const client = new TorBoxClient({ apiKey: 'tb-secret-key-123456', patience, fetchImpl: async () => new Response('short', { headers: { 'content-length': '5' } }) })
      await client.downloadFileToDisk({ getUrl: async () => 'https://cdn.example/f', destPath: join(dir, 'again.mkv'), totalSize: 5, streams: 1 })
      assert.ok(readFileSync(join(dir, 'moved.mkv')).equals(film), 'the moved film is as it was')
      assert.equal(readFileSync(join(dir, 'again.mkv'), 'utf8'), 'short')
    }
    // A disk without room for the end of a file, whether it says so or just takes less: nothing is taken for finished.
    const probe = await open(join(dir, 'probe'), 'w')
    const handles = Object.getPrototypeOf(probe)
    await probe.close()
    const { write } = handles
    for (const [streams, size] of [[1, 40_000], [1, 5000], [8, 17_000_000]]) {
      for (const full of [() => { throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }) }, async () => ({ bytesWritten: 0 })]) {
        const data = Buffer.alloc(size, 7)
        const room = size - 1000
        handles.write = async function (chunk, from, length, position) {
          const fits = Math.min(length, room - position)
          return fits > 0 ? write.call(this, chunk, from, fits, position) : full()
        }
        try {
          const client = new TorBoxClient({ apiKey: 'tb-secret-key-123456', fetchImpl: async (_url, init = {}) => {
            const [, from, to] = /bytes=(\d+)-(\d+)/.exec(init.headers?.Range || '') || []
            if (from !== undefined) return new Response(data.subarray(Number(from), Number(to) + 1), { status: 206 })
            return new Response(init.method === 'HEAD' ? null : data, { headers: { 'content-length': String(size), 'accept-ranges': 'bytes' } })
          } })
          const destPath = join(dir, 'full.mkv')
          await assert.rejects(client.downloadFileToDisk({ getUrl: async () => 'https://cdn.example/f', destPath, totalSize: size, streams }), /ENOSPC|disk/)
          assert.equal(existsSync(destPath) || existsSync(`${destPath}.shiro-tb.part`), false)
        } finally { handles.write = write }
      }
    }
    // The list can be a little off either way: the server of the file knows better.
    const real = Buffer.alloc(17_000_000, 5)
    const exact = new TorBoxClient({ apiKey: 'tb-secret-key-123456', fetchImpl: async (_url, init = {}) => {
      const [, from, to] = /bytes=(\d+)-(\d+)/.exec(init.headers?.Range || '') || []
      if (from === undefined) return new Response(init.method === 'HEAD' ? null : real, { headers: { 'content-length': String(real.length), 'accept-ranges': 'bytes' } })
      if (Number(from) >= real.length) return new Response('', { status: 416 })
      return new Response(real.subarray(Number(from), Number(to) + 1), { status: 206 })
    } })
    for (const [streams, listed] of [[8, real.length + 1], [8, real.length + 100_000], [8, real.length - 5], [1, real.length + 1]]) {
      const destPath = join(dir, `listed-${streams}-${listed}.mkv`)
      assert.equal((await exact.downloadFileToDisk({ getUrl: async () => 'https://cdn.example/f', destPath, totalSize: listed, streams })).bytes, real.length)
    }
    const placeholder = new TorBoxClient({ apiKey: 'tb-secret-key-123456', fetchImpl: async (_url, init = {}) => new Response(init.method === 'HEAD' ? null : 'try again later', { headers: { 'content-length': '15', 'accept-ranges': 'bytes' } }) })
    await assert.rejects(placeholder.downloadFileToDisk({ getUrl: async () => 'https://cdn.example/f', destPath: join(dir, 'cut.mkv'), totalSize: 1_400_000, streams: 8 }), /15 bytes for a file of/)
    assert.equal(existsSync(join(dir, 'cut.mkv')), false, 'half a film is not a film')
    const get = (path) => client.downloadFileToDisk({ getUrl: async () => 'https://cdn.example/f', destPath: path, streams: 1 })
    const first = get(destPath).then(() => 'written', (err) => err.message)
    assert.match(await get(join(dir, 'EP01.mkv')).catch((err) => err.message), /Another TorBox download/)
    writeFileSync(destPath, 'the viewer\'s own file')
    letGo()
    assert.match(await first, /already at this place/)
    assert.equal(readFileSync(destPath, 'utf8'), 'the viewer\'s own file')
    assert.equal(existsSync(`${destPath}.shiro-tb.part`), false)
    rmSync(destPath)
    await get(destPath)
    assert.equal(readFileSync(destPath, 'utf8'), 'from torbox', 'the place is free again afterwards')
    assert.equal(existsSync(`${destPath}.shiro-tb.part`), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// A TorBox release follows the same write rules as a torrent.
{
  const dir = mkdtempSync(join(tmpdir(), 'shiro-torbox-places-'))
  try {
    const files = [{ path: 'Show/Ep01.mkv' }, { path: 'Show/Ep02.mkv' }, { path: '../outside.mkv' }, { path: 'show/ep01.mkv' }]
    assert.deepEqual((await torboxWritePlaces(files, [0, 1], dir)).map((place) => place.destPath), [join(dir, 'Show', 'Ep01.mkv'), join(dir, 'Show', 'Ep02.mkv')])
    await assert.rejects(() => torboxWritePlaces(files, [], dir))
    await assert.rejects(() => torboxWritePlaces(files, [0, 2], dir), /no safe place/)
    await assert.rejects(() => torboxWritePlaces(files, [0, 3], dir), /taken/, 'two files of one release on one place')
    mkdirSync(join(dir, 'shiro-cache'))
    await assert.rejects(() => torboxWritePlaces([{ path: 'shiro-cache/Ep01.mkv' }], [0], dir), /taken/, 'the app\'s own folder is closed to it')
    mkdirSync(join(dir, 'Show'))
    writeFileSync(join(dir, 'Show', 'Ep02.mkv'), 'another release')
    await assert.rejects(() => torboxWritePlaces(files, [0, 1], dir), /taken/, 'a file that is already there is never written over')
    assert.equal(readFileSync(join(dir, 'Show', 'Ep02.mkv'), 'utf8'), 'another release')
    assert.equal((await torboxWritePlaces(files, [0], dir)).length, 1)
    // The next episode of a pack: its shared font is there already. Only a companion in exactly its size is taken for that.
    const pack = [{ path: 'Pack/Ep02.mkv', size: 9 }, { path: 'Pack/Fonts/a.ttf', size: 4 }]
    mkdirSync(join(dir, 'Pack', 'Fonts'), { recursive: true })
    writeFileSync(join(dir, 'Pack', 'Fonts', 'a.ttf'), 'font')
    const companions = new Set([1])
    assert.deepEqual((await torboxWritePlaces(pack, [0, 1], dir, { companions })).map((place) => place.isThere), [false, true])
    await assert.rejects(() => torboxWritePlaces(pack, [0, 1], dir), /taken/, 'not when it is what was asked for')
    writeFileSync(join(dir, 'Pack', 'Fonts', 'a.ttf'), 'another font')
    await assert.rejects(() => torboxWritePlaces(pack, [0, 1], dir, { companions }), /taken/, 'not in another size')
    writeFileSync(join(dir, 'Pack', 'Fonts', 'c.ttf'), Buffer.alloc(50_000, 7))
    assert.deepEqual((await torboxWritePlaces([pack[0], { path: 'Pack/Fonts/c.ttf', size: 50_100 }], [0, 1], dir, { companions })).map((place) => place.isThere), [false, true], 'the list can be a little off here too')
    // A torrent that was stopped leaves the full size with holes in it.
    const font = Buffer.from(Array.from({ length: 40_000 }, (_, i) => 1 + i % 255))
    const isThere = async (data, md5) => {
      writeFileSync(join(dir, 'Pack', 'Fonts', 'b.ttf'), data)
      try { return (await torboxWritePlaces([pack[0], { path: 'Pack/Fonts/b.ttf', size: data.length, md5 }], [0, 1], dir, { companions }))[1].isThere } catch { return false }
    }
    const sum = createHash('md5').update(font).digest('hex')
    writeFileSync(join(dir, 'Pack', 'Fonts', 'b.ttf'), font)
    assert.equal((await torboxWritePlaces([pack[0], { path: 'Pack/Fonts/b.ttf', size: font.length, md5: 'f'.repeat(32) }], [0, 1], dir, { companions, isSumWrong: (md5) => md5 === 'f'.repeat(32) }))[1].isThere, true, 'a sum known to be wrong is not gone by')
    assert.deepEqual(await torboxWritePlaces([pack[0], { path: 'Pack/Fonts/b.ttf', size: font.length, md5: 'f'.repeat(32) }], [0, 1], dir, { companions }).then(([, { isThere, isUnsure }]) => [isThere, isUnsure]), [false, true], 'one of the two is wrong')
    assert.deepEqual([await isThere(font), await isThere(font, sum), await isThere(font, sum.toUpperCase()), await isThere(font, 'f'.repeat(32))], [true, true, true, false])
    for (const [from, to] of [[0, 9000], [16_384, 32_768], [17_000, 33_384], [39_000, 40_000], [0, 40_000]]) assert.equal(await isThere(Buffer.from(font).fill(0, from, to)), false, `a hole from ${from}`)
    assert.equal(await isThere(Buffer.from(font).fill(0, 5, 6), sum), false)
    assert.equal(await isThere(Buffer.from(font).fill(0, 8192, 13_000)), true, 'a font can have some zeros of its own')
    // A sound track as large as this is gone through without holding up everything else, and a hole is found wherever it lies.
    const track = Buffer.alloc(120_000_000, 7)
    const trackSum = createHash('md5').update(track).digest('hex')
    writeFileSync(join(dir, 'Pack', 'Fonts', 'd.mka'), track)
    const whole = (md5) => torboxWritePlaces([pack[0], { path: 'Pack/Fonts/d.mka', size: track.length, md5 }], [0, 1], dir, { companions }).then((places) => places[1].isThere, () => false)
    let turns = 0
    let isChecking = true
    const turn = () => { turns++; if (isChecking) setImmediate(turn) }
    setImmediate(turn)
    assert.deepEqual([await whole(trackSum), await whole()], [true, true])
    isChecking = false
    assert.ok(turns > 100, `everything else got ${turns} turns`)
    writeFileSync(join(dir, 'Pack', 'Fonts', 'd.mka'), track.fill(0, 1024 * 1024 * 3 - 8192, 1024 * 1024 * 3 + 8192))
    assert.deepEqual([await whole(trackSum), await whole()], [false, false], 'also where two pieces of it meet')
    writeFileSync(join(dir, 'Pack', 'Fonts', 'a.ttf'), 'font')
    writeFileSync(join(dir, 'Pack', 'Ep02.mkv'), 'nine byte')
    await assert.rejects(() => torboxWritePlaces(pack, [0, 1], dir, { companions }), /taken/, 'a video is always checked by the torrent engine')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

{
  const drawerSrc = read('common/routes/library/components/DownloadDrawer.svelte')
  assert.match(drawerSrc, /pausableActiveStaging\s*=.*!t\.torbox/, 'Pause all must exclude TorBox staging rows')
  assert.match(drawerSrc, /resumablePausedStaging\s*=.*!t\.torbox/, 'Resume all must exclude TorBox staging rows')
}

// 9. TorBox restart disk confirmation (torboxKept proven entries + DiskProof.asked) and hashless magnet arrive/untrackOne race
{
  const { register } = await import('node:module')
  register(new URL('./torrent-worker-node-hook.mjs', import.meta.url))
  const { default: TorboxKept } = await import('../client/lib/torboxKept.js')
  const { default: DiskProof } = await import('../client/lib/diskProof.js')
  const { default: TorrentClient } = await import('../client/core/webtorrent.js')
  const { statSync } = await import('node:fs')
  const { storedDeliveryIntent } = await import('../common/modules/torrentDelivery.js')
  const dir = mkdtempSync(join(tmpdir(), 'shiro-torbox-diskproof-'))
  try {
    const dlDir = join(dir, 'downloads')
    const dataDir = join(dir, 'data')
    mkdirSync(join(dlDir, 'Show'), { recursive: true })
    mkdirSync(dataDir, { recursive: true })
    const epFile = join(dlDir, 'Show', 'Ep01.mkv')
    writeFileSync(epFile, Buffer.alloc(4096, 0x42))
    const st = statSync(epFile)
    const hash = 'c'.repeat(40)

    const kept1 = new TorboxKept({ downloadRoots: () => [dlDir] }, dataDir)
    await kept1.add(
      hash,
      { name: 'Show', magnetURI: `magnet:?xt=urn:btih:${hash}`, addedAt: Date.now() },
      [{ folder: dlDir, path: 'Show/Ep01.mkv', length: st.size }],
      () => true,
      [{ targetMediaId: 12345, targetEpisode: 1, fileIndex: 0, filePath: 'Show/Ep01.mkv', fileHash: 'fh1', folder: dlDir, length: st.size, mtimeMs: st.mtimeMs }]
    )
    await kept1.settled()
    kept1.close()

    // Simulate a fresh restart: new TorboxKept reading torbox.json + DiskProof.asked()
    const kept2 = new TorboxKept({ downloadRoots: () => [dlDir] }, dataDir)
    const dispatched = []
    const fakeClient = {
      destroyed: false,
      seasonalProofSessionId: 'sess-1',
      torrents: [],
      torrentCache: { get: async () => null },
      torboxKept: kept2,
      dispatch: (type, data) => dispatched.push({ type, data })
    }
    const proof = new DiskProof(fakeClient, {
      intents: () => [],
      cachedIntents: () => [],
      token: (v) => String(v || '').trim()
    })
    await proof.asked({ hash, targetMediaId: 12345, targetEpisode: 1, seasonalProofSessionId: 'sess-1', seasonalProofRunId: 'run-1' })
    const mapEvt = dispatched.find((e) => e.type === 'seasonalFileMappings')
    const proofEvt = dispatched.find((e) => e.type === 'seasonalDiskProof')
    assert.ok(mapEvt && mapEvt.data.mappings.length === 1 && mapEvt.data.mappings[0].filePath === 'Show/Ep01.mkv', 'TorBox restart emits seasonalFileMappings')
    assert.equal(proofEvt?.data?.proven, true, 'TorBox episode confirmed on disk after restart')

    // Kept from before the show was counted from 0: asked about episode 1, the file Ep01 noted under 2 is it. Asked about 2, which is
    // not there, one noted under 3 is not.
    await kept2.addProven(hash, [{ targetMediaId: 999, targetEpisode: 2, fileIndex: 0, filePath: 'Show/Ep01.mkv', fileHash: 'fh1', folder: dlDir, length: st.size, mtimeMs: st.mtimeMs }])
    dispatched.length = 0
    await proof.asked({ hash, targetMediaId: 999, targetEpisode: 1, seasonalProofSessionId: 'sess-1', seasonalProofRunId: 'run-1' })
    assert.deepEqual(dispatched.map((e) => [e.type, e.data.proven ?? e.data.mappings[0].targetEpisode]), [['seasonalFileMappings', 1], ['seasonalDiskProof', true]])
    dispatched.length = 0
    await proof.asked({ hash, targetMediaId: 12345, targetEpisode: 0, seasonalProofSessionId: 'sess-1', seasonalProofRunId: 'run-1' })
    assert.deepEqual(dispatched.map((e) => [e.type, e.data.proven]), [['seasonalDiskProof', false]], 'the file of episode 1 is not episode 0')
    // The same of a torrent's saved requests: each is the one its file says, whichever is asked about first.
    const intent = (episode, name) => ({ wantedEpisodes: [episode], targetMediaId: 999, targetEpisode: episode, fileIndexHints: [{ index: 0, path: name, source: 'index' }] })
    const pack = new DiskProof(fakeClient, { intents: (v) => v, cachedIntents: (v) => v, token: String })
    const holder = { _seasonalDeliveryIntents: [intent(6, 'Show - 05.mkv'), intent(8, 'Show - 07.mkv')] }
    for (const targetEpisode of [7, 5, 4]) pack.countedAnew(holder, { targetMediaId: 999, targetEpisode })
    assert.deepEqual(holder._seasonalDeliveryIntents.map((one) => one.targetEpisode), [5, 7])
    // An episode that is not there is never the next one, whose file is numbered on from the season before, or not at all.
    for (const name of ['Show - 31 [1080p].mkv', 'Show - The Sixth.mkv']) {
      writeFileSync(join(dlDir, name), Buffer.alloc(64, 0x31))
      const next = statSync(join(dlDir, name))
      const nextHash = name.includes('31') ? '31'.repeat(20) : '32'.repeat(20)
      await kept2.add(nextHash, { name: 'Show 26-50', magnetURI: `magnet:?xt=urn:btih:${nextHash}`, addedAt: Date.now(), partial: true }, [{ folder: dlDir, path: name, length: next.size }], () => true,
        [{ targetMediaId: 999, targetEpisode: 6, fileIndex: 5, filePath: name, fileHash: 'fh6', folder: dlDir, length: next.size, mtimeMs: next.mtimeMs }])
      const has = async (episode, path) => (await TorrentClient.prototype._torboxKeptMatch.call({ torboxKept: kept2 }, nextHash, intent(episode, path))).matched
      assert.deepEqual([await has(5, 'Show - 30 [1080p].mkv'), await has(6, name)], [false, true], name)
      dispatched.length = 0
      await proof.asked({ hash: nextHash, targetMediaId: 999, targetEpisode: 5, seasonalProofSessionId: 'sess-1', seasonalProofRunId: 'run-1' })
      assert.deepEqual(dispatched.map((e) => [e.type, e.data.proven]), [['seasonalDiskProof', false]], name)
      const one = { _seasonalDeliveryIntents: [intent(6, name)] }
      pack.countedAnew(one, { targetMediaId: 999, targetEpisode: 5 })
      assert.equal(one._seasonalDeliveryIntents[0].targetEpisode, 6, name)
    }

    // A film's request saved by an older version does not say that it is a film. The new one is the same request: it takes its place in the
    // torrent's record and among those that are kept until they are done.
    {
      const filmHash = '33'.repeat(20)
      const saves = []
      const quiet = () => {}
      const torrent = {
        infoHash: filmHash, staging: true, ready: false,
        files: [{ path: 'Interview 1.mkv', name: 'Interview 1.mkv', length: 100 }, { path: 'Film.mkv', name: 'Film.mkv', length: 900 }],
        _seasonalDeliveryIntents: [{ wantedEpisodes: [1], extrasTarget: false }]
      }
      const engine = Object.assign(Object.create(TorrentClient.prototype), { _events: {}, settings: {} })
      for (const name of ['dispatch', 'bumpTorrent', 'reportSoon', 'applySelectionAll', 'pauseIfNoSpace', 'watchAvailability', 'settle', 'alreadyHereMessage']) Object.defineProperty(engine, name, { value: quiet })
      Object.defineProperty(engine, 'torrents', { value: [torrent] })
      Object.defineProperty(engine, 'saveTorrent', { value: (one) => { saves.push(one) } })
      const wantedNow = () => { engine.resolveWanted(torrent); return [...torrent._wantedFileIndexes] }
      assert.deepEqual(wantedNow(), [0], 'the old request goes on as before')
      await engine._addTorrentLocked(`magnet:?xt=urn:btih:${filmHash}`, null, false, false, undefined, [1], { isFilm: true }, filmHash)
      assert.deepEqual(torrent._seasonalDeliveryIntents, [{ wantedEpisodes: [1], extrasTarget: false, isFilm: true }])
      assert.deepEqual([saves.length, wantedNow()], [1, [1]])

      const about = { name: 'Film', magnetURI: `magnet:?xt=urn:btih:${filmHash}`, addedAt: 1 }
      const savedAs = (stageOpts, episodes = [1]) => engine._savedRequest([about.magnetURI, filmHash, false, null, dlDir, episodes, stageOpts], filmHash)
      Object.defineProperty(engine, 'torboxKept', { value: kept2 })
      for (const more of [undefined, { unattended: true }]) {
        await kept2.ask(filmHash, about, savedAs(more))
        await kept2.ask(filmHash, about, savedAs(more, [2]))
        for (let i = 0; i < 2; i++) await engine._keepAsked(filmHash, about, savedAs({ ...more, isFilm: true }))
        assert.deepEqual(await kept2.requests(filmHash), [savedAs(more, [2]), savedAs({ ...more, isFilm: true })])
        await kept2.answered(filmHash, await kept2.requests(filmHash))
      }

      // The series' episode 1 and the film of one pack are two requests, whichever is asked for first. Neither takes the other's place.
      const pack = [...[1, 2].map((n) => ({ path: `Pack/Show - 0${n}.mkv`, name: `Show - 0${n}.mkv`, length: 300 })), { path: 'Pack/Show The Movie.mkv', name: 'Show The Movie.mkv', length: 900 }]
      const series = { isFilm: false }
      const film = { isFilm: true, filmTitles: ['Show the Movie'] }
      for (const order of [[series, film], [film, series]]) {
        Object.assign(torrent, { files: pack, _seasonalDeliveryIntents: [] })
        for (const opts of [...order, ...order]) await engine._addTorrentLocked(`magnet:?xt=urn:btih:${filmHash}`, null, false, false, undefined, [1], opts, filmHash)
        assert.deepEqual([torrent._seasonalDeliveryIntents.length, wantedNow().sort()], [2, [0, 2]])
        // As the torrent's record keeps them, and comes back from it.
        assert.deepEqual(torrent._seasonalDeliveryIntents.map(storedDeliveryIntent).map(({ isFilm }) => isFilm).sort(), [0, 1])
        for (const opts of [...order, ...order]) await engine._keepAsked(filmHash, about, savedAs(opts))
        assert.deepEqual(await kept2.requests(filmHash), order.map((opts) => savedAs(opts)))
        // Called something else by now, it is the same film.
        await engine._keepAsked(filmHash, about, savedAs({ ...film, filmTitles: ['Another Name'] }))
        assert.equal((await kept2.requests(filmHash)).length, 2)
        await kept2.answered(filmHash, await kept2.requests(filmHash))
      }
      // An episode asked for by an older version, and now again.
      await kept2.ask(filmHash, about, savedAs(undefined))
      await engine._keepAsked(filmHash, about, savedAs(series))
      assert.deepEqual(await kept2.requests(filmHash), [savedAs(series)])
      await kept2.answered(filmHash, [savedAs(series)])
    }

    // Fail closed if file is modified or deleted
    dispatched.length = 0
    writeFileSync(epFile, Buffer.alloc(128, 0x00))
    await proof.asked({ hash, targetMediaId: 12345, targetEpisode: 1, seasonalProofSessionId: 'sess-1', seasonalProofRunId: 'run-2' })
    assert.equal(dispatched.find((e) => e.type === 'seasonalDiskProof')?.data?.proven, false, 'modified TorBox file fails closed')
    kept2.close()

    // Hashless arrive() vs untrackOne() race + early-exit cleanup
    let finishRemoval
    const fakeEngine = {
      _arrivals: new Set(),
      _removals: new Map(),
      _removedAt: new Map(),
      _arrivalSeq: 0,
      _untrackOne: () => new Promise((resolve) => { finishRemoval = resolve }),
      arrive: TorrentClient.prototype.arrive,
      untrackOne: TorrentClient.prototype.untrackOne
    }
    // Case A: removal already under way, then hashless arrival resolves to same hash -> waits for removal, then proceeds
    const remA = fakeEngine.untrackOne(hash, false)
    const arrA = fakeEngine.arrive('')
    let aDone = false
    const aPromise = arrA(hash).then((ok) => { aDone = true; return ok })
    await new Promise((r) => setTimeout(r, 15))
    assert.equal(aDone, false, 'hashless arrival waits for earlier in-flight removal of same hash')
    finishRemoval()
    await remA
    assert.equal(await aPromise, true, 'hashless arrival proceeds once earlier removal completes')
    assert.equal(fakeEngine._arrivals.size, 0)

    // Case B: hashless arrival starts BEFORE untrackOne(hash) -> must be marked removed when hash resolves
    const arrB = fakeEngine.arrive('')
    const remB = fakeEngine.untrackOne(hash, false)
    finishRemoval()
    await remB
    assert.equal(await arrB(hash), false, 'hashless arrival removed mid-flight must not add release')
    assert.equal(fakeEngine._arrivals.size, 0)
    assert.equal(fakeEngine._removedAt.size, 0)

    // Case C: early-ending request cleans up immediately via done()
    const arrC = fakeEngine.arrive('')
    assert.equal(fakeEngine._arrivals.size, 1)
    arrC.done()
    assert.equal(fakeEngine._arrivals.size, 0, 'early-ending request never leaks in _arrivals')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

console.log('torbox selftest: ok')
