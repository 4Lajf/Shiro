/**
 * Pure TsukiHime row handling (no Electron imports, unit testable).
 *
 * Split out for the same reason `tokyotoshoParse.js` is: `tsukihime.js` reaches
 * `http.js`, which imports Electron's `net`, so anything running under plain Node —
 * the audit harness, the selftest — cannot touch the module at all. Mapping a row is
 * pure, and the harness has to map rows exactly the way production does or its coverage
 * numbers describe a pipeline nobody ships.
 */

/**
 * @param {any} row
 * @returns {import('../../../../common/modules/seasonal/grab/types.js').NyaaItem | null}
 */
export function mapTsukihimeTorrent (row) {
  if (!row || typeof row !== 'object') return null
  const btih = String(row.btih || row.info_hash || row.hash || '').trim().toLowerCase()
  const title = String(row.name || row.title || '').trim()
  if (!title && !btih) return null
  const group = row.group?.name || row.release_group || ''
  const nzbUrl = row.nzb_url ? String(row.nzb_url) : undefined
  return {
    title: title || btih,
    link: btih ? `magnet:?xt=urn:btih:${btih}` : String(row.link || ''),
    guid: String(row.id || row.nyaa_id || btih || title),
    pubDate: String(row.created_at || row.date || ''),
    seeders: Number(row.seeders || 0) || 0,
    trusted: !!(row.is_trusted || row.trusted),
    remake: !!(row.is_remake || row.remake),
    infoHash: btih,
    size: row.totalsize != null ? String(row.totalsize) : String(row.size || ''),
    kind: 'torrent',
    nzbUrl,
    host: 'tsukihime',
    releaseGroup: String(group)
  }
}

/**
 * Expand torrent rows into torrent + optional nzb candidates.
 * @param {any[]} rows
 */
export function expandTsukihimeRows (rows) {
  /** @type {import('../../../../common/modules/seasonal/grab/types.js').NyaaItem[]} */
  const out = []
  for (const row of rows || []) {
    const it = mapTsukihimeTorrent(row)
    if (!it) continue
    out.push(it)
    // Only emit NZB when we have a real NZB URL (has_nzb alone is not enough)
    if (it.nzbUrl) {
      out.push({
        ...it,
        kind: 'nzb',
        link: it.nzbUrl,
        guid: `nzb:${it.guid}`,
        host: 'tsukihime'
      })
    }
  }
  return out
}
