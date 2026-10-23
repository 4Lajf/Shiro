import { ANIMETOSHO_SITE } from '../../../../common/modules/seasonal/grab/animetoshoHosts.js'
import { nyaaIdentity } from '../../../../common/modules/seasonal/grab/nyaaCache.js'
/**
 * Pure AnimeTosho JSON shape handling (no Electron imports, unit testable).
 */

/**
 * AnimeTosho JSON responses vary by endpoint: a bare array, `{ torrents }`,
 * `{ data: [...] }`, or `{ data: { releases: [...] } }` for `episodes/{eid}`.
 * @param {any} data
 * @returns {any[]}
 */
export function animetoshoRows (data) {
  const invalid = () => {
    const error = new Error('invalid_animetosho_response')
    error.code = 'INVALID_PROVIDER_RESPONSE'
    throw error
  }
  const explicitError = (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false
    if (value.ok === false || value.success === false) return true
    for (const key of ['error', 'errors']) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) continue
      const problem = value[key]
      if (problem != null && problem !== false && problem !== '' &&
          (!Array.isArray(problem) || problem.length > 0)) return true
    }
    return false
  }
  const find = (value, depth = 0) => {
    if (Array.isArray(value)) return { recognized: true, rows: value }
    if (!value || typeof value !== 'object' || depth > 4 || explicitError(value)) return null
    if (value.id || value.info_hash || value.torrent_hash) return { recognized: true, rows: [value] }
    for (const key of ['releases', 'torrents', 'results', 'data']) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) continue
      const nestedValue = value[key]
      if (Array.isArray(nestedValue)) return { recognized: true, rows: nestedValue }
      if (nestedValue == null) return { recognized: true, rows: [] }
      if (typeof nestedValue !== 'object') return null
      if (Object.keys(nestedValue).length === 0) return { recognized: true, rows: [] }
      const nested = find(nestedValue, depth + 1)
      if (nested) return nested
      return null
    }
    return null
  }
  const found = find(data)
  if (!found) return invalid()
  if (found.rows.some((row) => !row || typeof row !== 'object' || Array.isArray(row) ||
    !(row.title || row.torrent_name || row.name || row.info_hash || row.torrent_hash || row.magnet || row.magnet_uri))) {
    return invalid()
  }
  return found.rows
}

/**
 * @param {any} row
 * @returns {import('../../../../common/modules/seasonal/grab/types.js').NyaaItem | null}
 */
/**
 * How much checking a release has actually had, 0–3.
 *
 * A boolean could not carry this. Measured across 91 releases on five episodes,
 * AnimeTosho reports two sources — `Nyaa` (89) and `nBT`/nekoBT (2) — and **no release
 * ever appears under both**, so cross-source corroboration is not available as a signal.
 * What is available forms a clear ladder:
 *
 *   3  archived — AnimeTosho pulled the file down, stored it and published its own copies
 *      and screenshots. The mirror row ("AkiraBox | GoFile | ZeroFS | …") is the visible
 *      proof. This is the strongest evidence a release is what it claims to be, and it is
 *      independent of Usenet: a fresh torrent with mirrors but no NZB still qualifies,
 *      which the previous `nzb_url` test got wrong.
 *   2  the source's own trusted badge — Nyaa's, inherited rather than invented.
 *   1  identity-verified source. nekoBT has open registration and named accounts, so a
 *      release posted under a group's account is real evidence the group name is genuine.
 *      It carries no trusted badge to inherit, so it cannot rank as high as one — but it
 *      is plainly better than an anonymous upload, which is the distinction a boolean lost.
 *   0  nothing known.
 *
 * @param {any} row
 * @returns {0|1|2|3}
 */
export function animetoshoTrustLevel (row) {
  const mirrors = Array.isArray(row?.ddl_mirrors)
    ? row.ddl_mirrors.filter((m) => m && m.url && String(m.provider || '').toLowerCase() !== 'usenet')
    : []
  if (mirrors.length) return 3
  // Nyaa's own uploader badge, when a caller supplies a row that has one. AnimeTosho does
  // not: measured across every documented endpoint, no response carries a `trusted` field,
  // so this level is reachable only from a tracker row fetched directly.
  if (row?.trusted === true) return 2
  const source = String(row?.source || row?.source_label || '').toLowerCase()
  if (source.includes('nbt') || source.includes('neko') || row?.nekobt_id) return 1
  /**
   * `status: complete` and `metadata_fetched` both mean AnimeTosho processed the torrent
   * and read its file list — not that it re-hosted or screened it.
   *
   * This used to award level 3, on the assumption that `status` was the flat API's way of
   * saying what the mirror list says. It is not: the two endpoints disagree outright. Death
   * Note reports 33 of 75 rows `complete` on the flat API while the v1 endpoint shows *zero*
   * of its 100 rows carrying a mirror. Level 3 is supposed to mean somebody published a
   * re-hosted copy — evidence about the file — so processing status belongs down here with
   * the other weak signals.
   */
  if (String(row?.status || '').toLowerCase() === 'complete') return 1
  if (row?.metadata_fetched === true) return 1
  return 0
}

/**
 * Upload date as something `Date.parse` accepts.
 *
 * The two endpoints disagree: `/json/v1/*` sends an ISO string, the flat `?q=`/`?eid=`
 * API sends Unix seconds. Stringifying the latter produced `"1754063323"`, which
 * `new Date()` rejects outright — so every flat-API row reached the comparator with an
 * unparseable date and lost the recency gate silently.
 * @param {any} row
 */
function animetoshoDate (row) {
  const ts = row?.timestamp ?? row?.date_added ?? row?.date
  if (ts == null || ts === '') return ''
  const n = Number(ts)
  // Seconds since epoch; milliseconds would put a plausible upload in the year 57000.
  if (Number.isFinite(n) && n > 0 && String(ts).trim() === String(n)) {
    return new Date(n * 1000).toISOString()
  }
  return String(ts)
}

export function mapAnimetoshoRow (row) {
  if (!row || typeof row !== 'object') return null
  const infoHash = String(row.info_hash || row.torrent_hash || '').trim().toLowerCase()
  const magnet = String(row.magnet || row.magnet_uri || '')
  const title = String(row.title || row.torrent_name || row.name || '').trim()
  if (!title && !infoHash) return null
  const nzbUrl = row.nzb_url || row.nzb || null
  const mirrors = Array.isArray(row.ddl_mirrors)
    ? row.ddl_mirrors.filter((m) => m && m.url && String(m.provider || '').toLowerCase() !== 'usenet')
    : []
  const torrentUrl = mirrors
    .map((m) => String(m.url || '').trim())
    .find((u) => /\.torrent(\?|#|$)/i.test(u) || /\/download\/\d+/i.test(u))
    || (row.torrent_url ? String(row.torrent_url).trim() : '')
    || (row.urls?.torrent ? String(row.urls.torrent).trim() : '')
    || (/\.torrent(\?|#|$)/i.test(String(row.link || '')) ? String(row.link).trim() : '')
  // Prefer HTTP .torrent when the index exposes one — magnets need a metadata round-trip.
  const link = torrentUrl
    || magnet
    || (infoHash ? `magnet:?xt=urn:btih:${infoHash}` : String(row.link || ''))
  /**
   * `/json/v1/*` nests the AniDB ids one level down; the flat API puts them at the root.
   * Both are read so the mapper stays the single shape for every endpoint.
   */
  const series = row.series && typeof row.series === 'object' ? row.series : {}
  const group = String(row.release_group || row.group || '').trim()
  const resolution = String(row.resolution || '').trim()
  const anidbEid = series.anidb_eid ?? row.anidb_eid ?? null
  const anidbAid = series.anidb_aid ?? row.anidb_aid ?? null
  const episodeNumber = series.episode_number ?? null
  const nyaaUrl = animetoshoNyaaViewUrl(row)
  return {
    title: title || infoHash,
    link,
    guid: String(row.id || infoHash || link),
    pubDate: animetoshoDate(row),
    // AnimeTosho's seeder field is a stale cache (often years old). Treat as unmeasured
    // until the modal scrape button or AutoGrab hydrate fills a live tracker count.
    seeders: null,
    // The ladder ranks a row; only the tracker's own badge (level 2) makes it `trusted`. A published
    // mirror (level 3) is not that: Anime Tosho keeps mirroring torrents nyaa deleted, so an Anime Tosho
    // row is trusted only through its listing (`listedTrust.js`: nyaa still has it, its files are safe).
    trustLevel: animetoshoTrustLevel(row),
    trusted: row?.trusted === true,
    /** Listing page. Also the fallback source of mirrors when a row arrives without them. */
    toshoUrl: row.urls?.view
      ? String(row.urls.view)
      : (row.link ? String(row.link) : (row.id ? `${ANIMETOSHO_SITE}/view/${row.id}` : undefined)),
    /**
     * AniDB ids the row already knows, kept so a caller can group an `?aid=` response by
     * episode without a second lookup — this is what lets a missing ani.zip eid be
     * recovered from releases we have already fetched.
     */
    ...(anidbEid != null ? { anidbEid: Number(anidbEid) } : {}),
    ...(anidbAid != null ? { anidbAid: Number(anidbAid) } : {}),
    ...(episodeNumber != null ? { anidbEpisodeNumber: Number(episodeNumber) } : {}),
    /**
     * Batch flag straight from the index, rather than inferred from the title.
     *
     * Only `/json/v1/*` carries it. It is a hint, not a decision: the resolver still has to
     * read the range out of the title, because a batch row says *that* it spans episodes
     * and never *which*.
     */
    ...(row.is_batch != null ? { isBatch: !!row.is_batch } : {}),
    /**
     * Direct-download mirrors, when the endpoint supplies them.
     *
     * `/json/v1/episodes/<eid>` carries `ddl_mirrors` inline; the flat `?q=` search does
     * not. Taking them here means an episode-addressed lookup needs no page scrape at all,
     * and the scrape is left for rows that arrived without them. The NZB entry is dropped
     * because `nzbUrl` already carries it and it is a different kind of thing — a download
     * the app performs itself, not a link handed to the browser.
     */
    mirrors: Array.isArray(row.ddl_mirrors)
      ? row.ddl_mirrors
        .filter((m) => m && m.url && String(m.provider || '').toLowerCase() !== 'usenet')
        .map((m) => ({ label: String(m.label || m.provider || 'Link'), url: String(m.url) }))
      : undefined,
    remake: false,
    infoHash,
    size: row.size_bytes != null ? String(row.size_bytes) : String(row.total_size || ''),
    kind: 'torrent',
    nzbUrl: nzbUrl ? String(nzbUrl) : undefined,
    host: 'animetosho',
    // Anime Tosho NEW lists this torrent: with nyaa's `exists` and a safe file list, that
    // makes it trusted (listedTrust.js).
    animetoshoListed: true,
    // The torrent's file names, where the endpoint lists them (the exact-hash lookup does).
    // A file without a name leaves the list unknown rather than shorter.
    ...(Array.isArray(row.files) && row.files.length && row.files.every((f) => typeof f?.filename === 'string' && f.filename)
      ? { fileNames: row.files.map((f) => f.filename) }
      : {}),
    // The same list with every file's size: what AutoGrab's NZB screen proves an NZB posting this torrent by (pick.js
    // `listingRefusal`). Bound to this hash; a file without a size leaves it unknown.
    ...(/^[a-f\d]{40}$/.test(infoHash) && Array.isArray(row.files) && row.files.length &&
      row.files.every((f) => typeof f?.filename === 'string' && f.filename && Number.isSafeInteger(f.size) && f.size >= 0)
      ? { listedFiles: { infoHash, name: String(row.torrent_name || title), files: row.files.map((f) => ({ path: f.filename, length: f.size })) } }
      : {}),
    /**
     * Structured metadata, present only on `/json/v1/*`.
     *
     * Both keys are omitted rather than set empty when the index does not know them. An
     * empty string here would survive `mergeByHash`'s spread and overwrite a good value
     * from the other endpoint for the same info hash.
     */
    ...(group ? { releaseGroup: group } : {}),
    ...(resolution ? { videoResolution: resolution } : {}),
    /**
     * The nyaa listing this release was ingested from, when Anime Tosho says so. It names the
     * torrent for AutoGrab's deletion check (nyaa deletes torrents for a reason, and Anime
     * Tosho keeps serving them) and, like a TsukiHime row's, gives the metadata resolver
     * nyaa's own `/download/<id>.torrent`, which is still hash-checked before use.
     */
    ...(nyaaUrl ? { nyaaUrl } : {})
  }
}

/**
 * `https://nyaa.si/view/<nyaa_id>` for a row Anime Tosho ingested from nyaa, or
 * `https://sukebei.nyaa.si/view/<nyaa_id>` when its `nyaa_subdom` says sukebei. Rows from
 * other sources (nekoBT) carry a negative placeholder id and name no nyaa listing.
 *
 * The same number names unrelated torrents on the two trackers, so any other non-null
 * subdomain names no listing at all (fail closed): reading it as plain nyaa.si would point the
 * deletion check at some other torrent, whose 200 would pass a deleted one.
 * @param {any} row
 * @returns {string}
 */
export function animetoshoNyaaViewUrl (row) {
  const source = String(row?.source || '').trim().toLowerCase()
  if (source && source !== 'nyaa') return ''
  const id = Number(row?.nyaa_id)
  if (!Number.isSafeInteger(id) || id <= 0) return ''
  const subdomain = row?.nyaa_subdom == null ? '' : String(row.nyaa_subdom).trim().toLowerCase()
  if (!subdomain || subdomain === 'www') return `https://nyaa.si/view/${id}`
  if (subdomain === 'sukebei') return `https://sukebei.nyaa.si/view/${id}`
  return ''
}

/**
 * The AniDB anime id most of these rows belong to.
 *
 * The flat `?q=` endpoint cannot describe a release — no mirror list, so no trust, and no
 * stated group or resolution — but it does name the anime, on every row. That makes a title
 * search usable as a way to *learn the id* and then ask the endpoints that can describe
 * things properly.
 *
 * A title search answers for one work, occasionally two when a sequel shares the name, so
 * the majority id is the show the query meant. Measured over four searches every row
 * carried an `anidb_aid` — 75/75, 18/18, 75/75, 19/19 — across only one or two distinct
 * ids, which is what makes this a pivot rather than a guess.
 *
 * @param {Array<{ anidbAid?: number }>} items
 * @returns {number | null}
 */
export function dominantAid (items) {
  /** @type {Map<number, number>} */
  const counts = new Map()
  let total = 0
  for (const it of items || []) {
    const aid = Number(it?.anidbAid)
    if (!Number.isFinite(aid) || aid <= 0) continue
    counts.set(aid, (counts.get(aid) || 0) + 1)
    total++
  }
  let best = null
  let bestCount = 0
  for (const [aid, n] of counts) {
    if (n > bestCount) { best = aid; bestCount = n }
  }
  /**
   * A lone row is one uploader's opinion, not a consensus.
   *
   * Observed on "BanG Dream! Episode of Roselia I": the search returned a single row and
   * this happily reported the aid of a *different* entry in the franchise. Pivoting on that
   * fetches a whole series of releases for the wrong work — worse than not pivoting, which
   * merely falls back to the flat rows.
   *
   * The majority test covers the other failure: a franchise title that matches several
   * seasons roughly evenly has no single answer, so it declines rather than picking one.
   */
  if (bestCount < 2 || bestCount * 2 <= total) return null
  return best
}

/**
 * Expand torrent rows into torrent + NZB variants.
 * @param {import('../../../../common/modules/seasonal/grab/types.js').NyaaItem[]} items
 */
export function withNzbVariants (items) {
  /** @type {import('../../../../common/modules/seasonal/grab/types.js').NyaaItem[]} */
  const out = []
  for (const it of items) {
    out.push(it)
    if (it.nzbUrl) {
      const nzb = { ...it, kind: 'nzb', link: it.nzbUrl, guid: `nzb:${it.guid}`, host: 'animetosho' }
      // The NZB is not the nyaa torrent; it must not inherit that torrent's listing as its own
      // identity or metadata URL. It is a post of the same files, though, so the listing it
      // came from rides along for AutoGrab's deletion check (`sourceNyaaUrl`).
      delete nzb.nyaaUrl
      const source = nyaaIdentity(it)
      if (source) nzb.sourceNyaaUrl = source.viewUrl
      out.push(nzb)
    }
  }
  return out
}
