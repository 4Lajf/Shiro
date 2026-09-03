/**
 * Identity checks for direct torrent metadata before it is handed to WebTorrent.
 *
 * A torrent URL is only a location; an upstream redirect or swapped response can point at
 * any swarm.  AutoGrab already has the selected release's v1 info hash, so bytes from a
 * direct URL must be parsed and bound to that identity before staging.
 */
import parseTorrent from 'parse-torrent'
import { isHttpTorrentMetadataUrl } from './torrentId.js'

const V1_INFO_HASH = /^[a-f0-9]{40}$/

/**
 * Canonicalize only the v1 SHA-1 identity used by Shiru's selected torrent rows.
 * @param {unknown} value
 * @returns {string | null}
 */
export function normalizeTorrentInfoHash (value) {
  const hash = String(value || '').trim().toLowerCase()
  return V1_INFO_HASH.test(hash) ? hash : null
}

/** @param {unknown} value */
function asTorrentBytes (value) {
  if (value instanceof Uint8Array) return value
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  return null
}

/** @param {unknown} value */
function compactError (value) {
  return String(value?.message || value || 'torrent_parse_failed').replace(/\s+/g, ' ').slice(0, 180)
}

/**
 * Parse downloaded `.torrent` bytes and fail closed unless they match the selected v1
 * info hash.  This deliberately accepts bytes only, never a URL or magnet, so validation
 * cannot fetch or contact peers as a side effect.
 *
 * @param {unknown} payload
 * @param {unknown} expectedInfoHash
 * @param {{ parseTorrentImpl?: (bytes: Uint8Array) => Promise<{ infoHash?: unknown }> | { infoHash?: unknown } }} [deps]
 * @returns {Promise<{
 *   ok: boolean,
 *   reason?: string,
 *   expectedInfoHash: string | null,
 *   observedInfoHash: string | null,
 *   bytes: number,
 *   parseError?: string
 * }>}
 */
export async function validateTorrentPayloadInfoHash (payload, expectedInfoHash, deps = {}) {
  const expected = normalizeTorrentInfoHash(expectedInfoHash)
  const suppliedExpected = String(expectedInfoHash || '').trim()
  if (!expected) {
    return {
      ok: false,
      reason: suppliedExpected ? 'expected_infohash_invalid' : 'expected_infohash_missing',
      expectedInfoHash: null,
      observedInfoHash: null,
      bytes: 0
    }
  }

  const bytes = asTorrentBytes(payload)
  if (!bytes) {
    return {
      ok: false,
      reason: 'torrent_payload_invalid',
      expectedInfoHash: expected,
      observedInfoHash: null,
      bytes: 0
    }
  }
  if (bytes.byteLength < 16) {
    return {
      ok: false,
      reason: 'torrent_too_small',
      expectedInfoHash: expected,
      observedInfoHash: null,
      bytes: bytes.byteLength
    }
  }

  try {
    const parseTorrentImpl = deps.parseTorrentImpl || parseTorrent
    const parsed = await parseTorrentImpl(bytes)
    const observed = normalizeTorrentInfoHash(parsed?.infoHash)
    if (!observed) {
      return {
        ok: false,
        reason: 'torrent_infohash_missing',
        expectedInfoHash: expected,
        observedInfoHash: null,
        bytes: bytes.byteLength
      }
    }
    if (observed !== expected) {
      return {
        ok: false,
        reason: 'torrent_infohash_mismatch',
        expectedInfoHash: expected,
        observedInfoHash: observed,
        bytes: bytes.byteLength
      }
    }
    return {
      ok: true,
      expectedInfoHash: expected,
      observedInfoHash: observed,
      bytes: bytes.byteLength
    }
  } catch (error) {
    return {
      ok: false,
      reason: 'torrent_parse_failed',
      expectedInfoHash: expected,
      observedInfoHash: null,
      bytes: bytes.byteLength,
      parseError: compactError(error)
    }
  }
}

/**
 * Resolve one AutoGrab stage payload without allowing a direct HTTP URL to escape its
 * selected identity check. Non-HTTP inputs (notably magnets) retain their native transport
 * shape; direct metadata is always converted to validated bytes before it can be staged.
 *
 * @param {unknown} torrentID
 * @param {unknown} expectedInfoHash
 * @param {{ fetchImpl?: typeof fetch, validateImpl?: typeof validateTorrentPayloadInfoHash }} [deps]
 * @returns {Promise<{
 *   payload: string | Uint8Array,
 *   kind: string,
 *   bytes?: number,
 *   error?: string,
 *   expectedInfoHash?: string | null,
 *   observedInfoHash?: string | null,
 *   parseError?: string
 * }>}
 */
export async function resolveVerifiedTorrentStagePayload (torrentID, expectedInfoHash, deps = {}) {
  const id = String(torrentID || '')
  if (!id) return { payload: '', kind: 'empty', error: 'empty_id' }
  const isHttp = /^https?:\/\//i.test(id)
  const isDirectMetadata = isHttpTorrentMetadataUrl(id)
  if (isHttp && !isDirectMetadata) {
    return {
      payload: '',
      kind: 'http_unverified_rejected',
      error: 'http_torrent_metadata_url_unrecognized',
      expectedInfoHash: normalizeTorrentInfoHash(expectedInfoHash),
      observedInfoHash: null
    }
  }
  if (!isDirectMetadata) {
    return { payload: id, kind: id.startsWith('magnet:') ? 'magnet' : 'passthrough' }
  }
  const expected = normalizeTorrentInfoHash(expectedInfoHash)
  if (!expected) {
    return {
      payload: '',
      kind: 'torrent_bytes_rejected',
      error: String(expectedInfoHash || '').trim() ? 'expected_infohash_invalid' : 'expected_infohash_missing',
      expectedInfoHash: null,
      observedInfoHash: null
    }
  }

  try {
    const fetchImpl = deps.fetchImpl || fetch
    const response = await fetchImpl(id, { redirect: 'follow' })
    if (!response?.ok) {
      return {
        payload: '',
        kind: 'torrent_bytes_rejected',
        error: `HTTP ${response?.status || 0}`,
        bytes: 0,
        expectedInfoHash: expected,
        observedInfoHash: null
      }
    }
    const payload = new Uint8Array(await response.arrayBuffer())
    const validateImpl = deps.validateImpl || validateTorrentPayloadInfoHash
    const identity = await validateImpl(payload, expected)
    if (!identity.ok) {
      return {
        payload: '',
        kind: 'torrent_bytes_rejected',
        error: identity.reason || 'torrent_identity_unverified',
        bytes: identity.bytes,
        expectedInfoHash: identity.expectedInfoHash,
        observedInfoHash: identity.observedInfoHash,
        ...(identity.parseError ? { parseError: identity.parseError } : {})
      }
    }
    return {
      payload,
      kind: 'torrent_bytes',
      bytes: identity.bytes,
      expectedInfoHash: identity.expectedInfoHash,
      observedInfoHash: identity.observedInfoHash
    }
  } catch (error) {
    return {
      payload: '',
      kind: 'torrent_bytes_rejected',
      error: compactError(error),
      expectedInfoHash: expected,
      observedInfoHash: null
    }
  }
}
