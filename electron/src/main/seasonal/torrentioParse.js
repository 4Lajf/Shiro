/**
 * Pure Torrentio shape handling — split from `torrentio.js` so the audit harness can
 * run it under plain Node, same reason `animetoshoParse.js` and `newznabParse.js` exist.
 */

const BASE = 'https://torrentio.strem.fun'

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
  const seeders = Number((stats.match(/👤\s*(\d+)/) || [])[1] || 0) || 0
  const size = (stats.match(/💾\s*([\d.]+\s*[KMGT]i?B)/i) || [])[1] || ''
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
    // Which file inside the torrent holds the episode; the client selects on it.
    fileIdx: Number.isFinite(Number(stream.fileIdx)) ? Number(stream.fileIdx) : undefined,
    releaseGroup: ''
  }
}
