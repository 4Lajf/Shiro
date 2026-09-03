import assert from 'node:assert/strict'
import {
  normalizeTorrentInfoHash,
  resolveVerifiedTorrentStagePayload,
  validateTorrentPayloadInfoHash
} from './torrentPayload.js'

const EXPECTED = '0123456789abcdef0123456789abcdef01234567'
const OTHER = '89abcdef0123456789abcdef0123456789abcdef'
const bytes = Uint8Array.from({ length: 32 }, (_, index) => index)

async function validateAs (infoHash, payload, expectedInfoHash) {
  return validateTorrentPayloadInfoHash(payload, expectedInfoHash, {
    parseTorrentImpl: async (received) => {
      assert.ok(received instanceof Uint8Array, 'only downloaded bytes reach the torrent parser')
      return { infoHash }
    }
  })
}

export async function torrentPayloadSelftest () {
  assert.equal(normalizeTorrentInfoHash(EXPECTED.toUpperCase()), EXPECTED)
  assert.equal(normalizeTorrentInfoHash('not-a-torrent-hash'), null)

  const matched = await validateAs(EXPECTED, bytes, EXPECTED)
  assert.equal(matched.ok, true)
  assert.equal(matched.observedInfoHash, EXPECTED)

  const mismatched = await validateAs(OTHER, bytes, EXPECTED)
  assert.equal(mismatched.ok, false)
  assert.equal(mismatched.reason, 'torrent_infohash_mismatch')
  assert.equal(mismatched.expectedInfoHash, EXPECTED)
  assert.equal(mismatched.observedInfoHash, OTHER)

  const malformed = await validateTorrentPayloadInfoHash(bytes, EXPECTED, {
    parseTorrentImpl: async () => { throw new Error('bad bencode') }
  })
  assert.equal(malformed.ok, false)
  assert.equal(malformed.reason, 'torrent_parse_failed')

  let fetches = 0
  const directUrl = 'https://nyaa.si/download/42'
  const direct = await resolveVerifiedTorrentStagePayload(directUrl, EXPECTED, {
    fetchImpl: async (url, options) => {
      fetches++
      assert.equal(url, directUrl)
      assert.equal(options.redirect, 'follow')
      return new Response(bytes, { status: 200 })
    },
    validateImpl: (payload, expectedInfoHash) => validateAs(EXPECTED, payload, expectedInfoHash)
  })
  assert.equal(fetches, 1)
  assert.equal(direct.kind, 'torrent_bytes')
  assert.ok(direct.payload instanceof Uint8Array)
  assert.equal(direct.observedInfoHash, EXPECTED)

  const swapped = await resolveVerifiedTorrentStagePayload(directUrl, EXPECTED, {
    fetchImpl: async () => new Response(bytes, { status: 200 }),
    validateImpl: (payload, expectedInfoHash) => validateAs(OTHER, payload, expectedInfoHash)
  })
  assert.equal(swapped.payload, '', 'a swapped direct URL never reaches stage as a URL or bytes')
  assert.equal(swapped.kind, 'torrent_bytes_rejected')
  assert.equal(swapped.error, 'torrent_infohash_mismatch')
  assert.equal(swapped.observedInfoHash, OTHER)

  let missingIdentityFetches = 0
  const missingIdentity = await resolveVerifiedTorrentStagePayload(directUrl, '', {
    fetchImpl: async () => {
      missingIdentityFetches++
      return new Response(bytes, { status: 200 })
    }
  })
  assert.equal(missingIdentity.payload, '')
  assert.equal(missingIdentity.error, 'expected_infohash_missing')
  assert.equal(missingIdentityFetches, 0, 'a hashless direct URL is rejected before network/stage')

  const magnet = `magnet:?xt=urn:btih:${EXPECTED}`
  const preservedMagnet = await resolveVerifiedTorrentStagePayload(magnet, EXPECTED, {
    fetchImpl: async () => {
      throw new Error('magnets must not be fetched as HTTP metadata')
    }
  })
  assert.equal(preservedMagnet.payload, magnet)
  assert.equal(preservedMagnet.kind, 'magnet')

  const unknownHttp = await resolveVerifiedTorrentStagePayload('https://example.test/download?id=42', EXPECTED, {
    fetchImpl: async () => {
      throw new Error('unrecognized HTTP endpoints must never reach the worker fetch fallback')
    }
  })
  assert.equal(unknownHttp.payload, '')
  assert.equal(unknownHttp.kind, 'http_unverified_rejected')

  return { matched, mismatched, direct, swapped, preservedMagnet }
}

if (process.argv[1] && new URL(import.meta.url).pathname === new URL(`file://${process.argv[1].replace(/\\/g, '/')}`).pathname) {
  await torrentPayloadSelftest()
  console.log('torrent payload identity self-test passed')
}
