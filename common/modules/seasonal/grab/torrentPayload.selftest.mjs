import assert from 'node:assert/strict'
import {
  expectedInfoHashMagnet,
  normalizeTorrentInfoHash,
  resolveVerifiedTorrentStagePayload,
  validateAutoGrabStagePayload,
  validateTorrentMagnetInfoHash,
  validateTorrentPayloadInfoHash
} from './torrentPayload.js'
import { readFileSync } from 'node:fs'
import { directTorrentMetadataUrls, selectedTorrentV1InfoHash, servedTorrentMetadataUrl } from './torrentId.js'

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
  assert.equal(
    selectedTorrentV1InfoHash({ link: `magnet:?dn=Fixture&xt=urn:btih:${EXPECTED.toUpperCase()}` }),
    EXPECTED,
    'a magnet-only legacy row has the same v1 identity in AutoGrab and the benchmark'
  )
  assert.equal(
    selectedTorrentV1InfoHash({ infoHash: 'not-a-v1-hash', link: `magnet:?xt=urn:btih:${EXPECTED}` }),
    null,
    'a malformed explicit identity must not be silently replaced by a different magnet identity'
  )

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
  const indexUrl = 'https://animetosho.org/download/42/torrent'
  assert.deepEqual(
    directTorrentMetadataUrls({
      link: directUrl,
      toshoUrl: 'https://animetosho.org/view/42',
      mirrors: [
        { url: 'https://animetosho.org/storage/42.torrent' },
        { url: directUrl }
      ]
    }),
    [directUrl, 'https://animetosho.org/storage/42.torrent'],
    'enqueue receives every direct metadata mirror, but never a listing page or duplicate'
  )
  assert.deepEqual(
    directTorrentMetadataUrls({ link: 'https://nyaa.si/view/43?comment=1' }),
    ['https://nyaa.si/download/43.torrent'],
    'a Nyaa view URL becomes its deterministic metadata endpoint before any index or magnet fallback'
  )
  // Port audit 6 G9: the index server's hand-off (`answer.handoff.torrentUrl`) is used for the hash its answer delivered, only.
  const served = { delivered: { hash: EXPECTED, via: 'torrent' }, handoff: { torrentUrl: 'https://nyaa.si/download/42.torrent' } }
  assert.equal(servedTorrentMetadataUrl(served, EXPECTED), 'https://nyaa.si/download/42.torrent')
  assert.equal(servedTorrentMetadataUrl(served, EXPECTED.toUpperCase()), 'https://nyaa.si/download/42.torrent', 'hash case does not matter')
  assert.equal(servedTorrentMetadataUrl(served, 'b'.repeat(40)), null, 'another release than the delivered one gets no served URL')
  assert.equal(servedTorrentMetadataUrl({ ...served, handoff: { torrentUrl: 'https://nyaa.si/view/42' } }, EXPECTED), null, 'a listing page is no .torrent')
  assert.equal(servedTorrentMetadataUrl({ ...served, handoff: null }, EXPECTED), null)
  assert.equal(servedTorrentMetadataUrl(null, EXPECTED), null)
  const enqueueSource = readFileSync(new URL('./enqueue.js', import.meta.url), 'utf8')
  assert.match(enqueueSource, /servedTorrentMetadataUrl\(releaseIndexClient\(\)\?\.answer\(target\), hash\)/, 'enqueue puts the served hand-off first')
  assert.doesNotMatch(enqueueSource, /toshoByHash/, 'enqueue asks Anime Tosho for no hash itself')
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

  const indexBytes = Uint8Array.from({ length: 32 }, (_, index) => index + 64)
  const directThenIndexOrder = []
  const directThenIndex = await resolveVerifiedTorrentStagePayload(directUrl, EXPECTED, {
    fetchImpl: async (url) => {
      directThenIndexOrder.push(`fetch:${url}`)
      return new Response(url === directUrl ? bytes : indexBytes, { status: 200 })
    },
    indexLookup: async (expectedInfoHash) => {
      directThenIndexOrder.push(`index:${expectedInfoHash}`)
      return { ok: true, rows: [{ infoHash: expectedInfoHash, link: indexUrl }] }
    },
    validateImpl: (payload, expectedInfoHash) => validateAs(
      payload[0] === bytes[0] ? OTHER : EXPECTED,
      payload,
      expectedInfoHash
    )
  })
  assert.equal(directThenIndex.kind, 'torrent_bytes')
  assert.deepEqual(
    directThenIndexOrder,
    [`fetch:${directUrl}`, `index:${EXPECTED}`, `fetch:${indexUrl}`],
    'candidate direct metadata is exhausted before exact-hash index metadata'
  )
  assert.deepEqual(directThenIndex.directAttempts?.map((attempt) => attempt.source), [
    'candidate_direct',
    'animetosho_exact_infohash'
  ])
  assert.equal(directThenIndex.indexLookup?.status, 'matched')

  const directIndexMagnetOrder = []
  const directIndexMagnet = await resolveVerifiedTorrentStagePayload(directUrl, EXPECTED, {
    fetchImpl: async (url) => {
      directIndexMagnetOrder.push(`fetch:${url}`)
      return new Response(bytes, { status: 200 })
    },
    indexLookup: async (expectedInfoHash) => {
      directIndexMagnetOrder.push(`index:${expectedInfoHash}`)
      return { ok: true, rows: [{ infoHash: expectedInfoHash, link: indexUrl }] }
    },
    validateImpl: (payload, expectedInfoHash) => validateAs(OTHER, payload, expectedInfoHash)
  })
  assert.equal(directIndexMagnet.kind, 'magnet_fallback')
  assert.match(String(directIndexMagnet.payload), new RegExp(`^magnet:\\?xt=urn:btih:${EXPECTED}`, 'i'))
  assert.deepEqual(
    directIndexMagnetOrder,
    [`fetch:${directUrl}`, `index:${EXPECTED}`, `fetch:${indexUrl}`],
    'magnet resolution is reached only after candidate and exact-hash index bytes both fail identity'
  )
  assert.notEqual(directIndexMagnet.payload, directUrl, 'a mismatched direct response never falls through as its URL')
  assert.notEqual(directIndexMagnet.payload, indexUrl, 'a mismatched index response never falls through as its URL')

  const indexMirrorFirstUrl = 'https://animetosho.org/storage/index-mirror-first.torrent'
  const indexMirrorSecondUrl = 'https://animetosho.org/storage/index-mirror-second.torrent'
  const indexMirrorOrder = []
  const indexMirrors = await resolveVerifiedTorrentStagePayload('https://example.test/not-torrent', EXPECTED, {
    fetchImpl: async (url) => {
      indexMirrorOrder.push(`fetch:${url}`)
      return new Response(
        Uint8Array.from({ length: 32 }, (_, index) => index + (url === indexMirrorFirstUrl ? 1 : 2)),
        { status: 200 }
      )
    },
    indexLookup: async (expectedInfoHash) => {
      indexMirrorOrder.push(`index:${expectedInfoHash}`)
      return {
        ok: true,
        rows: [{
          infoHash: expectedInfoHash,
          link: indexMirrorFirstUrl,
          mirrors: [{ url: indexMirrorSecondUrl }]
        }]
      }
    },
    validateImpl: (payload, expectedInfoHash) => validateAs(
      payload[0] === 2 ? EXPECTED : OTHER,
      payload,
      expectedInfoHash
    )
  })
  assert.equal(indexMirrors.kind, 'torrent_bytes', 'a later exact-hash index mirror must precede magnet fallback')
  assert.deepEqual(
    indexMirrorOrder,
    [`index:${EXPECTED}`, `fetch:${indexMirrorFirstUrl}`, `fetch:${indexMirrorSecondUrl}`],
    'every exact-infohash index mirror is exhausted in source order before magnet fallback'
  )
  assert.deepEqual(indexMirrors.directAttempts?.map((attempt) => attempt.source), [
    'animetosho_exact_infohash',
    'animetosho_exact_infohash'
  ])

  let mismatchedIndexUrlFetched = false
  const mismatchedIndexRow = await resolveVerifiedTorrentStagePayload(directUrl, EXPECTED, {
    fetchImpl: async (url) => {
      if (url === indexUrl) mismatchedIndexUrlFetched = true
      return new Response(bytes, { status: 200 })
    },
    indexLookup: async () => ({ ok: true, rows: [{ infoHash: OTHER, link: indexUrl }] }),
    validateImpl: (payload, expectedInfoHash) => validateAs(OTHER, payload, expectedInfoHash)
  })
  assert.equal(mismatchedIndexRow.kind, 'magnet_fallback')
  assert.equal(mismatchedIndexUrlFetched, false, 'an index row must repeat the selected hash before its URL is fetched')

  const timedOutIndex = await resolveVerifiedTorrentStagePayload('https://example.test/not-torrent', EXPECTED, {
    indexLookupTimeoutMs: 5,
    indexLookup: async () => new Promise(() => {})
  })
  assert.equal(timedOutIndex.kind, 'magnet_fallback')
  assert.equal(timedOutIndex.indexLookup?.status, 'unavailable')
  assert.match(String(timedOutIndex.indexLookup?.error), /torrent_metadata_index_timeout:5ms/)

  const swapped = await resolveVerifiedTorrentStagePayload(directUrl, EXPECTED, {
    fetchImpl: async () => new Response(bytes, { status: 200 }),
    validateImpl: (payload, expectedInfoHash) => validateAs(OTHER, payload, expectedInfoHash)
  })
  assert.match(String(swapped.payload), new RegExp(`^magnet:\\?xt=urn:btih:${EXPECTED}`, 'i'))
  assert.equal(swapped.kind, 'magnet_fallback')
  assert.equal(swapped.observedInfoHash, EXPECTED)
  assert.equal(swapped.directAttempts?.[0]?.error, 'torrent_infohash_mismatch')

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
  const validatedMagnet = await validateTorrentMagnetInfoHash(magnet, EXPECTED, {
    parseTorrentImpl: async (received) => {
      assert.equal(received, magnet, 'magnet identity is parsed locally without a network fetch')
      return { infoHash: EXPECTED }
    }
  })
  assert.equal(validatedMagnet.ok, true)
  const mismatchedMagnet = await validateTorrentMagnetInfoHash(
    `magnet:?xt=urn:btih:${OTHER}`,
    EXPECTED,
    { parseTorrentImpl: async () => ({ infoHash: OTHER }) }
  )
  assert.equal(mismatchedMagnet.ok, false)
  assert.equal(mismatchedMagnet.reason, 'magnet_infohash_mismatch')
  const workerRejectedMagnet = await validateAutoGrabStagePayload(
    `magnet:?xt=urn:btih:${OTHER}`,
    EXPECTED,
    { parseTorrentImpl: async () => ({ infoHash: OTHER }) }
  )
  assert.equal(workerRejectedMagnet.ok, false, 'the worker-side seasonal stage guard rejects a mismatched btih')
  assert.equal(workerRejectedMagnet.kind, 'magnet')
  assert.equal(workerRejectedMagnet.reason, 'magnet_infohash_mismatch')
  const workerRejectedUrl = await validateAutoGrabStagePayload(directUrl, EXPECTED)
  assert.equal(workerRejectedUrl.ok, false, 'the worker-side guard refuses a raw direct URL')
  assert.equal(workerRejectedUrl.reason, 'stage_payload_unverified')
  const preservedMagnet = await resolveVerifiedTorrentStagePayload(magnet, EXPECTED, {
    fetchImpl: async () => {
      throw new Error('magnets must not be fetched as HTTP metadata')
    }
  })
  assert.equal(preservedMagnet.payload, magnet)
  assert.equal(preservedMagnet.kind, 'magnet')

  let directBeforeMagnetCalls = 0
  const directBeforeMagnet = await resolveVerifiedTorrentStagePayload(magnet, EXPECTED, {
    directUrls: [directUrl],
    fetchImpl: async () => {
      directBeforeMagnetCalls++
      return new Response(bytes, { status: 200 })
    },
    validateImpl: (payload, expectedInfoHash) => validateAs(EXPECTED, payload, expectedInfoHash)
  })
  assert.equal(directBeforeMagnet.kind, 'torrent_bytes', 'a known magnet stays last-resort when direct metadata exists')
  assert.equal(directBeforeMagnetCalls, 1)

  const rejectedMagnet = await resolveVerifiedTorrentStagePayload(`magnet:?xt=urn:btih:${OTHER}`, EXPECTED, {
    parseTorrentImpl: async () => ({ infoHash: OTHER })
  })
  assert.equal(rejectedMagnet.payload, '')
  assert.equal(rejectedMagnet.kind, 'magnet_rejected')
  assert.equal(rejectedMagnet.error, 'magnet_infohash_mismatch')

  let transientCalls = 0
  const retriedDirect = await resolveVerifiedTorrentStagePayload(directUrl, EXPECTED, {
    fetchImpl: async () => {
      transientCalls++
      return transientCalls === 1
        ? new Response('busy', { status: 503 })
        : new Response(bytes, { status: 200 })
    },
    validateImpl: (payload, expectedInfoHash) => validateAs(EXPECTED, payload, expectedInfoHash),
    sleepImpl: async () => {}
  })
  assert.equal(retriedDirect.kind, 'torrent_bytes')
  assert.equal(transientCalls, 2, 'transient direct metadata failures retry before a magnet fallback')
  assert.equal(retriedDirect.directAttempts?.length, 2)
  assert.equal(retriedDirect.directAttempts?.[0]?.retryDelayMs, 400)

  const alternateUrl = 'https://nyaa.si/download/43'
  const alternateDirect = await resolveVerifiedTorrentStagePayload(directUrl, EXPECTED, {
    directUrls: [alternateUrl],
    fetchImpl: async (url) => new Response(bytes, { status: url === directUrl ? 404 : 200 }),
    validateImpl: (payload, expectedInfoHash) => validateAs(EXPECTED, payload, expectedInfoHash)
  })
  assert.equal(alternateDirect.kind, 'torrent_bytes')
  assert.equal(alternateDirect.directAttempts?.length, 2, 'every direct metadata mirror is exhausted before the magnet')
  assert.equal(alternateDirect.directAttempts?.[1]?.url, alternateUrl)

  const tooLarge = await resolveVerifiedTorrentStagePayload(directUrl, EXPECTED, {
    fetchImpl: async () => new Response(bytes, { status: 200, headers: { 'content-length': '999' } }),
    validateImpl: (payload, expectedInfoHash) => validateAs(EXPECTED, payload, expectedInfoHash),
    maxBytes: 128
  })
  assert.equal(tooLarge.kind, 'magnet_fallback')
  assert.match(String(tooLarge.directAttempts?.[0]?.error), /torrent_metadata_too_large/)

  let timeoutCalls = 0
  const timedOut = await resolveVerifiedTorrentStagePayload(directUrl, EXPECTED, {
    timeoutMs: 5,
    fetchImpl: async (_url, { signal }) => {
      timeoutCalls++
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    },
    sleepImpl: async () => {}
  })
  assert.equal(timedOut.kind, 'magnet_fallback')
  assert.equal(timeoutCalls, 3, 'timeouts receive only the configured initial attempt plus bounded retries')
  assert.match(String(timedOut.directAttempts?.[0]?.error), /torrent_metadata_timeout:5ms/)

  const noStream = await resolveVerifiedTorrentStagePayload(directUrl, EXPECTED, {
    fetchImpl: async () => ({ ok: true, status: 200, headers: { get: () => null }, body: null }),
    sleepImpl: async () => {}
  })
  assert.equal(noStream.kind, 'magnet_fallback')
  assert.equal(noStream.directAttempts?.[0]?.error, 'torrent_metadata_stream_unavailable')

  const builtMagnet = expectedInfoHashMagnet(EXPECTED, { title: 'Fixture', trackers: ['udp://tracker.example/announce'] })
  assert.match(builtMagnet, new RegExp(`xt=urn:btih:${EXPECTED}`, 'i'))
  assert.match(builtMagnet, /dn=Fixture/)
  assert.match(builtMagnet, /tr=udp%3A%2F%2Ftracker\.example%2Fannounce/)

  const unknownHttp = await resolveVerifiedTorrentStagePayload('https://example.test/download?id=42', EXPECTED, {
    fetchImpl: async () => {
      throw new Error('unrecognized HTTP endpoints must never reach the worker fetch fallback')
    }
  })
  assert.equal(unknownHttp.kind, 'magnet_expected_hash')
  assert.match(String(unknownHttp.payload), new RegExp(`^magnet:\\?xt=urn:btih:${EXPECTED}`, 'i'))

  return { matched, mismatched, direct, swapped, preservedMagnet, retriedDirect, alternateDirect, tooLarge }
}

if (process.argv[1] && new URL(import.meta.url).pathname === new URL(`file://${process.argv[1].replace(/\\/g, '/')}`).pathname) {
  await torrentPayloadSelftest()
  console.log('torrent payload identity self-test passed')
}
