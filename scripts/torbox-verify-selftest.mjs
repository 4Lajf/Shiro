// Focused red-first selftest for TorBoxClient.#isStillTheSame() (Forensic #33c):
// - 403 / 410 expired CDN links during post-download sample verification refresh the URL once (deduped)
//   and verify against the refreshed URL instead of failing open.
// - Swapped file discovered after a 403 / 410 URL refresh triggers reload / rejection.
// - Persistent 403 / 410, non-206 (200/404/500/503), wrong Content-Range/length, and network errors
//   fail CLOSED (never silently accept an unverified multi-part file, and clean up .part).
// - Transient single-probe network/503 hiccup recovers cleanly on retry without full re-download.
//
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/torbox-verify-selftest.mjs
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TorBoxClient } from '../client/lib/torbox.js'

const DATA = Buffer.alloc(17 * 1024 * 1024)
for (let i = 0; i < DATA.length; i += 4096) DATA.writeUInt32BE(i ^ 0x5a5a5a5a, i)
const SWAPPED = Buffer.alloc(DATA.length, 0xaa)

function rangeReply (buf, rangeHeader, opts = {}) {
  const m = /^bytes=(\d+)-(\d+)$/.exec(String(rangeHeader || ''))
  assert.ok(m, `expected Range header, got ${rangeHeader}`)
  const start = Number(m[1])
  const end = Math.min(buf.length - 1, Number(m[2]))
  const slice = buf.subarray(start, end + 1)
  return new Response(opts.body ?? slice, {
    status: opts.status ?? 206,
    headers: {
      'content-range': opts.contentRange ?? `bytes ${start}-${end}/${buf.length}`,
      'content-length': String((opts.body ?? slice).length)
    }
  })
}

let passed = 0
const ok = async (name, fn) => {
  await fn()
  passed++
  console.log(`  ok ${name}`)
}

const dir = mkdtempSync(join(tmpdir(), 'shiru-torbox-verify-'))
try {
  // 1. 403 on verification probes -> refreshes URL ONCE (deduped) and verifies against fresh URL
  await ok('403 during #isStillTheSame refreshes URL once and succeeds on matching bytes', async () => {
    let rangeCount = 0
    let refreshCalls = 0
    let freshProbes = 0
    const client = new TorBoxClient({
      apiKey: 'tb-key-123456',
      patience: { retryMs: 5, headMs: 2000, stallMs: 5000 },
      fetchImpl: async (url, init = {}) => {
        if (init.method === 'HEAD') {
          return new Response(null, { status: 200, headers: { 'content-length': String(DATA.length), 'accept-ranges': 'bytes' } })
        }
        const range = init.headers?.Range
        const m = /^bytes=(\d+)-(\d+)$/.exec(String(range || ''))
        const isSample = m && (Number(m[2]) - Number(m[1]) + 1) <= 64 * 1024
        if (isSample) {
          if (String(url).includes('?old')) return new Response('expired', { status: 403 })
          freshProbes++
          return rangeReply(DATA, range)
        }
        rangeCount++
        return rangeReply(DATA, range)
      }
    })
    const destPath = join(dir, 'refresh-403-ok.mkv')
    await client.downloadFileToDisk({
      getUrl: async (force) => {
        if (force) refreshCalls++
        return force ? 'https://cdn.example/f?fresh' : 'https://cdn.example/f?old'
      },
      destPath,
      totalSize: DATA.length,
      streams: 8
    })
    assert.equal(rangeCount, 8, 'downloaded in 8 parts once')
    assert.equal(refreshCalls, 1, 'parallel 403 verification probes share one URL refresh')
    assert.equal(freshProbes, 8, 'all 8 verification probes ran against the refreshed URL')
    assert.ok(readFileSync(destPath).equals(DATA))
  })

  // 2. 410 during verification when file was swapped -> refreshes URL, detects mismatch, reloads swapped file
  await ok('410 during #isStillTheSame refreshes URL and catches a swapped file instead of failing open', async () => {
    let refreshCalls = 0
    let partDownloads = 0
    const client = new TorBoxClient({
      apiKey: 'tb-key-123456',
      patience: { retryMs: 5, headMs: 2000, stallMs: 5000 },
      fetchImpl: async (url, init = {}) => {
        if (init.method === 'HEAD') {
          return new Response(null, { status: 200, headers: { 'content-length': String(DATA.length), 'accept-ranges': 'bytes' } })
        }
        const range = init.headers?.Range
        const m = /^bytes=(\d+)-(\d+)$/.exec(String(range || ''))
        const isSample = m && (Number(m[2]) - Number(m[1]) + 1) <= 64 * 1024
        if (isSample) {
          if (String(url).includes('?old')) return new Response('gone', { status: 410 })
          return rangeReply(SWAPPED, range)
        }
        partDownloads++
        // First pass: half DATA, half SWAPPED (mixed file). Second pass (on ?fresh): all SWAPPED.
        const buf = String(url).includes('?fresh') ? SWAPPED : (partDownloads <= 4 ? DATA : SWAPPED)
        return rangeReply(buf, range)
      }
    })
    const destPath = join(dir, 'refresh-410-swapped.mkv')
    await client.downloadFileToDisk({
      getUrl: async (force) => {
        if (force) refreshCalls++
        return force ? 'https://cdn.example/f?fresh' : 'https://cdn.example/f?old'
      },
      destPath,
      totalSize: DATA.length,
      streams: 8
    })
    assert.equal(refreshCalls, 1)
    assert.equal(partDownloads, 16, 'mixed file detected after 410 refresh and re-downloaded cleanly')
    assert.ok(readFileSync(destPath).equals(SWAPPED), 'published file is the consistent swapped file, not a mixed file')
  })

  // 3. Persistent 403 / 410 even after refresh fails CLOSED
  for (const status of [403, 410]) {
    await ok(`persistent ${status} after URL refresh fails closed and deletes .part`, async () => {
      let refreshCalls = 0
      const client = new TorBoxClient({
        apiKey: 'tb-key-123456',
        patience: { retryMs: 5, headMs: 2000, stallMs: 5000 },
        fetchImpl: async (_url, init = {}) => {
          if (init.method === 'HEAD') {
            return new Response(null, { status: 200, headers: { 'content-length': String(DATA.length), 'accept-ranges': 'bytes' } })
          }
          const range = init.headers?.Range
          const m = /^bytes=(\d+)-(\d+)$/.exec(String(range || ''))
          const isSample = m && (Number(m[2]) - Number(m[1]) + 1) <= 64 * 1024
          if (isSample) return new Response('denied', { status })
          return rangeReply(DATA, range)
        }
      })
      const destPath = join(dir, `persistent-${status}.mkv`)
      await assert.rejects(
        client.downloadFileToDisk({
          getUrl: async (force) => {
            if (force) refreshCalls++
            return force ? 'https://cdn.example/f?fresh' : 'https://cdn.example/f?old'
          },
          destPath,
          totalSize: DATA.length,
          streams: 8
        }),
        /verify|integrity|another file/i
      )
      assert.equal(refreshCalls, 1, `attempted one URL refresh on ${status}`)
      assert.equal(existsSync(destPath), false, 'destPath must not be published when verification fails')
      assert.equal(existsSync(`${destPath}.shiru-tb.part`), false, '.part file must be cleaned up')
    })
  }

  // 4. Non-206 statuses (200, 404, 500, 503) during verification fail CLOSED
  for (const status of [200, 404, 500, 503]) {
    await ok(`non-206 status ${status} during #isStillTheSame fails closed`, async () => {
      const client = new TorBoxClient({
        apiKey: 'tb-key-123456',
        patience: { retryMs: 5, headMs: 2000, stallMs: 5000 },
        fetchImpl: async (_url, init = {}) => {
          if (init.method === 'HEAD') {
            return new Response(null, { status: 200, headers: { 'content-length': String(DATA.length), 'accept-ranges': 'bytes' } })
          }
          const range = init.headers?.Range
          const m = /^bytes=(\d+)-(\d+)$/.exec(String(range || ''))
          const isSample = m && (Number(m[2]) - Number(m[1]) + 1) <= 64 * 1024
          if (isSample) return new Response('not-206', { status })
          return rangeReply(DATA, range)
        }
      })
      const destPath = join(dir, `non206-${status}.mkv`)
      await assert.rejects(
        client.downloadFileToDisk({
          getUrl: async () => 'https://cdn.example/f',
          destPath,
          totalSize: DATA.length,
          streams: 8
        }),
        /verify|integrity|another file/i
      )
      assert.equal(existsSync(destPath), false)
      assert.equal(existsSync(`${destPath}.shiru-tb.part`), false)
    })
  }

  // 5. Wrong Content-Range start or truncated sample body fails CLOSED
  for (const [label, opts] of [
    ['wrong-offset', { contentRange: `bytes 999999-1065534/${DATA.length}` }],
    ['truncated-body', { body: DATA.subarray(0, 128) }]
  ]) {
    await ok(`malformed 206 (${label}) during #isStillTheSame fails closed`, async () => {
      const client = new TorBoxClient({
        apiKey: 'tb-key-123456',
        patience: { retryMs: 5, headMs: 2000, stallMs: 5000 },
        fetchImpl: async (_url, init = {}) => {
          if (init.method === 'HEAD') {
            return new Response(null, { status: 200, headers: { 'content-length': String(DATA.length), 'accept-ranges': 'bytes' } })
          }
          const range = init.headers?.Range
          const m = /^bytes=(\d+)-(\d+)$/.exec(String(range || ''))
          const isSample = m && (Number(m[2]) - Number(m[1]) + 1) <= 64 * 1024
          if (isSample) return rangeReply(DATA, range, opts)
          return rangeReply(DATA, range)
        }
      })
      const destPath = join(dir, `bad206-${label}.mkv`)
      await assert.rejects(
        client.downloadFileToDisk({
          getUrl: async () => 'https://cdn.example/f',
          destPath,
          totalSize: DATA.length,
          streams: 8
        }),
        /verify|integrity|another file/i
      )
      assert.equal(existsSync(destPath), false)
      assert.equal(existsSync(`${destPath}.shiru-tb.part`), false)
    })
  }

  // 6. Network errors during verification fail CLOSED
  await ok('network errors during #isStillTheSame fail closed instead of returning true', async () => {
    const client = new TorBoxClient({
      apiKey: 'tb-key-123456',
      patience: { retryMs: 5, headMs: 2000, stallMs: 5000 },
      fetchImpl: async (_url, init = {}) => {
        if (init.method === 'HEAD') {
          return new Response(null, { status: 200, headers: { 'content-length': String(DATA.length), 'accept-ranges': 'bytes' } })
        }
        const range = init.headers?.Range
        const m = /^bytes=(\d+)-(\d+)$/.exec(String(range || ''))
        const isSample = m && (Number(m[2]) - Number(m[1]) + 1) <= 64 * 1024
        if (isSample) throw new TypeError('fetch failed: ECONNRESET')
        return rangeReply(DATA, range)
      }
    })
    const destPath = join(dir, 'neterr.mkv')
    await assert.rejects(
      client.downloadFileToDisk({
        getUrl: async () => 'https://cdn.example/f',
        destPath,
        totalSize: DATA.length,
        streams: 8
      }),
      /verify|integrity|another file/i
    )
    assert.equal(existsSync(destPath), false)
    assert.equal(existsSync(`${destPath}.shiru-tb.part`), false)
  })

  // 7. Transient single-probe error/503 recovers on retry without re-downloading the whole file
  await ok('transient single-probe network error recovers on retry without re-downloading', async () => {
    let partDownloads = 0
    let failedOnce = false
    const client = new TorBoxClient({
      apiKey: 'tb-key-123456',
      patience: { retryMs: 5, headMs: 2000, stallMs: 5000 },
      fetchImpl: async (_url, init = {}) => {
        if (init.method === 'HEAD') {
          return new Response(null, { status: 200, headers: { 'content-length': String(DATA.length), 'accept-ranges': 'bytes' } })
        }
        const range = init.headers?.Range
        const m = /^bytes=(\d+)-(\d+)$/.exec(String(range || ''))
        const isSample = m && (Number(m[2]) - Number(m[1]) + 1) <= 64 * 1024
        if (isSample) {
          if (!failedOnce) {
            failedOnce = true
            throw new TypeError('transient socket reset')
          }
          return rangeReply(DATA, range)
        }
        partDownloads++
        return rangeReply(DATA, range)
      }
    })
    const destPath = join(dir, 'transient-recover.mkv')
    await client.downloadFileToDisk({
      getUrl: async () => 'https://cdn.example/f',
      destPath,
      totalSize: DATA.length,
      streams: 8
    })
    assert.equal(failedOnce, true)
    assert.equal(partDownloads, 8, 'transient verification blip retried without re-downloading file')
    assert.ok(readFileSync(destPath).equals(DATA))
  })
} finally {
  rmSync(dir, { recursive: true, force: true })
}

console.log(`torbox-verify selftest: ${passed} passed`)
