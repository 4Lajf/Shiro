/**
 * Pure Torrentio shape handling — split from `torrentio.js` so the audit harness can
 * run it under plain Node, same reason `animetoshoParse.js` and `newznabParse.js` exist.
 */

import { measuredSeederCount } from './providerSeeders.js'
const BASE = 'https://torrentio.strem.fun'

/** A successful Stremio stream response always owns an array-valued `streams` field. */
export function torrentioStreams (payload) {
  const errorValue = payload && typeof payload === 'object'
    ? (payload.error ?? payload.errors)
    : null
  const explicitError = errorValue != null && errorValue !== false && errorValue !== '' &&
    (!Array.isArray(errorValue) || errorValue.length > 0)
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
      payload.ok === false || payload.success === false || explicitError ||
      !Object.prototype.hasOwnProperty.call(payload, 'streams') ||
      !Array.isArray(payload.streams) ||
      payload.streams.some((stream) => !stream || typeof stream !== 'object' || Array.isArray(stream) ||
        !(stream.infoHash || stream.title || stream.name))) {
    const error = new Error('invalid_torrentio_response')
    error.code = 'INVALID_PROVIDER_RESPONSE'
    throw error
  }
  return payload.streams
}

/**
 * Stremio uses a zero-based file index. Do not coerce null/blank/fractional values: JavaScript
 * turns `null` into zero, which would silently select the first file in a multi-file torrent.
 * @param {unknown} value
 * @returns {number | undefined}
 */
function torrentioFileIndex (value) {
  if (value == null || (typeof value === 'string' && !value.trim())) return undefined
  const index = Number(value)
  return Number.isInteger(index) && index >= 0 ? index : undefined
}

/**
 * Torrentio puts the provider-resolved inner file on a later title line. It is the only
 * evidence that lets us reconcile `fileIdx` with a real torrent manifest: raw torrent-file
 * and video-only indexes differ whenever a release contains subtitles, fonts, or NFOs.
 *
 * Keep the literal path rather than attempting to reinterpret it here. The delivery layer
 * later requires it to identify exactly one video file in the immutable manifest.
 * @param {string[]} lines
 * @returns {string | undefined}
 */
function torrentioInnerFilePath (lines) {
  for (const line of lines.slice(1)) {
    // The final line is usually `👤 … 💾 …`; it is metadata, not a path. A path can be a
    // bare filename, hence do not require a slash, but do require a familiar media suffix.
    if (/👤|💾|⚙️|\bseed(?:er)?s?\b/i.test(line)) continue
    if (/\.(?:mkv|mp4|avi|webm|m4v|mov|ts|m2ts|wmv|flv|ogv)(?:\s*)$/i.test(line)) return line
  }
  return undefined
}

/**
 * The two id schemes do **not** number episodes the same way, and using one number for
 * both silently returns the wrong cour. Verified against Mushoku Tensei II Part 2
 * (AniList ep 1 = season-continuous ep 13):
 *
 *   kitsu:47694:1        -> S02E13  ✅  Kitsu entries are per-part, so ep 1 is ep 1
 *   kitsu:47694:13       -> 0 streams   (the entry only has 12)
 *   tt13293588:2:1       -> S02E01  ❌  Part *1*'s première — wrong episode, right show
 *   tt13293588:2:13      -> S02E13  ✅  IMDb/TVDB number a season straight through
 *
 * So Kitsu takes the part-relative episode and IMDb takes the season-continuous one
 * (`mappedEpisode`, ani.zip's `episodeNumber`). For a non-split season the two are
 * equal and the distinction costs nothing.
 *
 * @param {{
 *   kitsuId?: number|string,
 *   imdbId?: string,
 *   episode?: number,
 *   mappedEpisode?: number,
 *   season?: number,
 *   movie?: boolean
 * }} opts
 * @returns {string}
 */
export function torrentioUrl (opts = {}) {
  const ep = Number(opts.episode) || 1
  const kitsu = String(opts.kitsuId || '').trim()
  if (kitsu) {
    return opts.movie
      ? `${BASE}/stream/movie/kitsu:${kitsu}.json`
      : `${BASE}/stream/series/kitsu:${kitsu}:${ep}.json`
  }
  const imdb = String(opts.imdbId || '').trim()
  if (!imdb) return ''
  const season = Number(opts.season) > 0 ? Number(opts.season) : 1
  const seasonEp = Number(opts.mappedEpisode) > 0 ? Number(opts.mappedEpisode) : ep
  return opts.movie
    ? `${BASE}/stream/movie/${imdb}.json`
    : `${BASE}/stream/series/${imdb}:${season}:${seasonEp}.json`
}

/**
 * Torrentio packs the release name, the inner file path and a stats line into one
 * newline-separated `title`. The first line is the torrent's own name — that is what the
 * resolver has to parse, and the later lines would derail it.
 * @param {any} stream
 * @returns {import('../../../../common/modules/seasonal/grab/types.js').NyaaItem | null}
 */
export function mapTorrentioStream (stream) {
  if (!stream || typeof stream !== 'object') return null
  const infoHash = String(stream.infoHash || '').trim().toLowerCase()
  const lines = String(stream.title || '').split('\n').map((l) => l.trim()).filter(Boolean)
  const release = lines[0] || String(stream.name || '').replace(/\s+/g, ' ').trim()
  if (!release && !infoHash) return null
  // "👤 42 💾 1.4 GB ⚙️ …" — seeders live in the stats line, not in a field.
  const stats = lines.find((l) => /👤|\bseed/i.test(l)) || ''
  const seederText = (stats.match(/👤\s*(\d+)/) || [])[1]
  const seeders = measuredSeederCount(seederText)
  const size = (stats.match(/💾\s*([\d.]+\s*[KMGT]i?B)/i) || [])[1] || ''
  const fileIdx = torrentioFileIndex(stream.fileIdx)
  const fileIdxPath = torrentioInnerFilePath(lines)
  return {
    title: release || infoHash,
    link: infoHash ? `magnet:?xt=urn:btih:${infoHash}` : '',
    guid: infoHash || release,
    pubDate: '',
    seeders,
    // Aggregated from public trackers with no curation — never presented as trusted.
    trusted: false,
    remake: false,
    infoHash,
    size,
    /**
     * The 💾 figure describes the file `fileIdx` points at, not the torrent.
     *
     * Torrentio resolves a specific episode inside a release and reports that episode's
     * bytes, so a complete-series pack arrives stating one episode's size — measured on
     * Attack on Titan, `[Trix] … (S01-04 + OVAs) (COMPLETE)` reports 322 MB and
     * `[Anime Time] … (Complete Collection)` 514 MB. The size-efficiency term then divided
     * those by the pack's 25-episode span, so the row scored as though it delivered 0.06
     * GiB an episode and outranked every honestly-measured release.
     */
    sizeIsPerFile: true,
    kind: 'torrent',
    host: 'torrentio',
    // Which file inside the torrent holds the provider-resolved episode. The client may use
    // it to avoid a broad pack, while verification still requires independent evidence.
    ...(fileIdx !== undefined
      ? {
          fileIdx,
          fileIdxSource: 'torrentio',
          // A numeric index without this literal path is deliberately not actionable by the
          // client: it is retained in the audit ledger as an unusable provider claim.
          ...(fileIdxPath ? { fileIdxPath } : {})
        }
      : {}),
    releaseGroup: ''
  }
}
