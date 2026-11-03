/**
 * SeaDex (https://releases.moe) curated anime release lookup.
 * @see https://releases.moe/about/
 */
import { status } from '@/modules/networking.js'
import { isVideoFilePath } from './videoFiles.js'
import { scopedState } from '@/modules/scopedState.js'
import Debug from 'debug'

const debug = Debug('ui:seadex')
const SEADEX_ENTRIES = 'https://releases.moe/api/collections/entries/records'
const CACHE_TTL_MS = 60 * 60 * 1000

/**
 * The response cache and its revision. A host-level timeout can abandon a fetch while its
 * production parser continues in the background. Resetting an audit row must therefore
 * invalidate eventual writes (`revision`) as well as clearing the values already present.
 * The app keeps one per process; the strict benchmark keeps one per show (scopedState.js).
 * @typedef {{ cache: Map<number, { at: number, torrents: SeaDexTorrentMeta[] }>, revision: number }} SeadexCacheState
 */
/** @type {SeadexCacheState} */
const processCache = { cache: new Map(), revision: 0 }
/** @returns {SeadexCacheState} */
const cacheState = () => scopedState('seadex', () => ({ cache: new Map(), revision: 0 }), processCache)

/**
 * Clear the process-local SeaDex response cache.
 *
 * This is deliberately a test/audit seam rather than normal application behaviour: the
 * desktop keeps these immutable responses for an hour.  A strict offline replay must start
 * each entry cold, however, so every SeaDex fact which can influence that entry is either
 * fetched through its recorded transport or the entry is left unproven.  Keeping the seam
 * here avoids a benchmark reaching into module internals.
 */
export function resetSeadexCacheForTest () {
  const state = cacheState()
  state.revision++
  state.cache.clear()
}

/**
 * @typedef {Object} SeaDexTorrentMeta
 * @property {string} infoHash
 * @property {boolean} isBest
 * @property {string} releaseGroup
 * @property {boolean} dualAudio
 * @property {string} tracker
 * @property {string} url
 * @property {string} created
 * @property {{ name: string, length: number }[]} files
 * @property {number} sourceAnilistId
 * @property {SeaDexListedTorrent[]} listing every torrent SeaDex lists under that id, this one included
 */

/**
 * One torrent of SeaDex's listing for an AniList id, by its video files alone: a private tracker's torrent (its hash
 * redacted, never a candidate itself) still says which files the curated release of that entry holds.
 * @typedef {{ source: 'seadex', infoHash: string | null, files: { name: string, length: number }[] }} SeaDexListedTorrent
 */


/**
 * Validate an ID-filtered SeaDex response and flatten its torrent rows.
 *
 * `null` means the response cannot prove it belongs to the requested AniList ID. An empty
 * array is a valid, identity-bound response with no torrents.
 *
 * @param {any} data
 * @param {number} anilistId
 * @returns {SeaDexTorrentMeta[] | null}
 */
export function seadexTorrentsFromResponse (data, anilistId) {
  const id = Number(anilistId)
  if (!Number.isSafeInteger(id) || id <= 0) return null
  const entries = Array.isArray(data?.items) ? data.items : null
  // `filter=alID=...` is only a request, not proof that the service honoured it. Reject the
  // whole response if even one record omits or contradicts that identity; otherwise a bad
  // upstream/cache response could be relabelled with the requested show by the caller.
  if (!entries || entries.some((entry) => Number(entry?.alID) !== id)) return null

  /** @type {SeaDexListedTorrent[]} */
  const listing = []
  for (const entry of entries) {
    for (const tr of entry?.expand?.trs || []) {
      const infoHash = String(tr.infoHash || '').toLowerCase().trim()
      const files = (Array.isArray(tr.files) ? tr.files : []).map((f) => ({ name: String(f?.name || ''), length: Number(f?.length) || 0 }))
        .filter((f) => isVideoFilePath(f.name))
      if (files.length) listing.push({ source: 'seadex', infoHash: /^[a-f\d]{40}$/.test(infoHash) ? infoHash : null, files })
    }
  }
  /** @type {SeaDexTorrentMeta[]} */
  const torrents = []
  for (const entry of entries) {
    for (const tr of entry?.expand?.trs || []) {
      const infoHash = String(tr.infoHash || '').toLowerCase().trim()
      if (!infoHash || infoHash.includes('<redacted>') || infoHash.includes('redacted')) continue
      torrents.push({
        infoHash,
        isBest: !!tr.isBest,
        releaseGroup: String(tr.releaseGroup || '').trim(),
        dualAudio: !!tr.dualAudio,
        tracker: String(tr.tracker || '').trim(),
        url: String(tr.url || '').trim(),
        created: String(tr.created || ''),
        sourceAnilistId: id,
        files: Array.isArray(tr.files)
          ? tr.files.map((f) => ({ name: String(f?.name || ''), length: Number(f?.length) || 0 }))
          : [],
        listing
      })
    }
  }
  return torrents
}

/**
 * SeaDex's torrents for an AniList id. A failed lookup (an HTTP error, a network error, an answer for another id) with no cached
 * answer reads as none, unless `reportFailure` is set: then it throws (`SeaDexUnavailableError`), so the search records SeaDex
 * as a failed source instead of an answer of nothing (owner spec E3). A cached answer still stands in for a failed refresh.
 * @param {number} anilistId
 * @param {{ reportFailure?: boolean }} [opts]
 * @returns {Promise<SeaDexTorrentMeta[]>}
 */
export async function fetchSeadexTorrents (anilistId, { reportFailure = false } = {}) {
  const id = Number(anilistId)
  if (!Number.isFinite(id) || id <= 0) return []
  if (status.value === 'offline') return []
  const state = cacheState()
  const startedAtRevision = state.revision

  const cached = state.cache.get(id)
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.torrents

  try {
    const url = `${SEADEX_ENTRIES}?expand=trs&filter=alID=${id}&perPage=50`
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' }
    })
    if (!res?.ok) {
      debug(`SeaDex HTTP ${res?.status} for alID=${id}`)
      if (cached) return cached.torrents
      if (reportFailure) throw new SeaDexUnavailableError(`seadex_http_${res?.status ?? 'none'}`)
      return []
    }
    const data = await res.json()
    const torrents = seadexTorrentsFromResponse(data, id)
    if (!torrents) {
      debug(`SeaDex identity mismatch for alID=${id}`)
      if (reportFailure) throw new SeaDexUnavailableError('seadex_identity_mismatch')
      return []
    }
    // A stale continuation must not repopulate an entry that an independent strict replay
    // just cleared. Returning an empty old result is safer than smuggling its SeaDex facts
    // into the next target without a trace.
    if (startedAtRevision !== state.revision) return []
    state.cache.set(id, { at: Date.now(), torrents })
    debug(`SeaDex alID=${id}: ${torrents.length} public torrents`)
    return torrents
  } catch (e) {
    if (e instanceof SeaDexUnavailableError) throw e
    debug(`SeaDex fetch failed for alID=${id}`, e?.message || e)
    if (startedAtRevision !== state.revision) return []
    if (cached) return cached.torrents
    if (reportFailure) throw new SeaDexUnavailableError(`seadex_fetch_failed: ${e?.message || e}`)
    return []
  }
}

/** SeaDex could not answer for the id (see `fetchSeadexTorrents`' `reportFailure`). */
export class SeaDexUnavailableError extends Error {
  /** @param {string} message */
  constructor (message) {
    super(message)
    this.name = 'SeaDexUnavailableError'
    this.code = 'SEADEX_UNAVAILABLE'
  }
}
