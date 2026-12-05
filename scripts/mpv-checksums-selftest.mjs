/**
 * Verifies `electron/mpv-checksums.json` and `electron/scripts/verifiedMpv.cjs`:
 * - Manifest lists pinned `win32-x64` release with valid 64-hex SHA-256 checksum and HTTPS GitHub URL
 * - `sha256Of` computes exact digests
 * - `ensureVerifiedMpv` verifies SHA-256, rejects tampered archives before extraction, and reuses cached verified archives offline
 * - Unpinned win32 architecture fails loudly instead of downloading an unverified binary
 *
 * Run: node --experimental-default-type=module scripts/mpv-checksums-selftest.mjs
 */
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { ensureVerifiedMpv, sha256Of } = require('../electron/scripts/verifiedMpv.cjs')
const manifest = require('../electron/mpv-checksums.json')

assert.ok(manifest.release, 'release tag present')
assert.ok(manifest.files?.['win32-x64'], 'win32-x64 target must be pinned')
const win = manifest.files['win32-x64']
assert.match(win.url, /^https:\/\/github\.com\/shinchiro\/mpv-winbuild-cmake\/releases\/download\//)
assert.match(win.sha256, /^[0-9a-f]{64}$/i, 'SHA-256 must be 64 hex chars')
assert.equal(win.library, 'libmpv-2.dll')

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-mpv-verify-'))
try {
  // 1. sha256Of exact match
  const payload = Buffer.from('shiru-libmpv-checksum-test')
  const samplePath = path.join(tmp, 'sample.bin')
  fs.writeFileSync(samplePath, payload)
  const expected = crypto.createHash('sha256').update(payload).digest('hex')
  assert.equal(await sha256Of(samplePath), expected)

  const fakePins = {
    release: 'test-1',
    files: {
      'win32-x64': {
        filename: 'mpv-test.7z',
        library: 'libmpv-2.dll',
        url: 'https://example.invalid/mpv-test.7z',
        sha256: expected
      }
    }
  }
  const cacheDir = path.join(tmp, 'cache')
  const outDir = path.join(tmp, 'out')

  // 2. Rejects tampered download whose SHA-256 does not match pin
  const badFetch = async () => ({
    ok: true,
    status: 200,
    body: new ReadableStream({
      start (controller) {
        controller.enqueue(Buffer.from('tampered-bytes'))
        controller.close()
      }
    })
  })
  await assert.rejects(
    () => ensureVerifiedMpv({ platformName: 'win32', arch: 'x64', cacheDir, outDir, pins: fakePins, fetchImpl: badFetch }),
    /is not the pinned file/
  )

  // 3. Accepts matching SHA-256 download, extracts library, and reuses cached archive offline on second call
  let fetches = 0
  const goodFetch = async () => {
    fetches++
    return {
      ok: true,
      status: 200,
      body: new ReadableStream({
        start (controller) {
          controller.enqueue(payload)
          controller.close()
        }
      })
    }
  }
  const extractImpl = ({ destPath }) => {
    fs.mkdirSync(path.dirname(destPath), { recursive: true })
    fs.writeFileSync(destPath, Buffer.from('MZ-fake-dll'))
  }
  const first = await ensureVerifiedMpv({ platformName: 'win32', arch: 'x64', cacheDir, outDir, pins: fakePins, fetchImpl: goodFetch, extractImpl })
  assert.equal(fetches, 1)
  assert.ok(fs.existsSync(first.libraryPath))

  const second = await ensureVerifiedMpv({
    platformName: 'win32',
    arch: 'x64',
    cacheDir,
    outDir,
    pins: fakePins,
    fetchImpl: async () => { throw new Error('must not fetch when verified cache exists') },
    extractImpl
  })
  assert.equal(second.libraryPath, first.libraryPath)

  // 4. Unpinned win32 architecture fails loudly
  await assert.rejects(
    () => ensureVerifiedMpv({ platformName: 'win32', arch: 'ia32', cacheDir, outDir, pins: fakePins }),
    /No pinned SHA-256/
  )
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log('mpv-checksums-selftest: ok')
