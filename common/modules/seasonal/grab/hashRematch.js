/**
 * Dead-torrent → Newznab info_hash= rematch helpers (pure).
 */

/** Cap Newznab info_hash rematches per cascade phase. */
export const MAX_HASH_REMATCH = 6

/**
 * Dead torrent infoHashes eligible for Newznab info_hash= revive.
 * Prefer SeaDex Best → SeaDex → other; skip hashes already covered by an NZB row.
 * @param {Array<{ kind?: string, infoHash?: string, seeders?: number, trusted?: boolean, seadex?: boolean, seadexBest?: boolean, host?: string }>} items
 * @param {{ max?: number }} [opts]
 * @returns {string[]}
 */
export function collectDeadTorrentHashes (items, opts = {}) {
  const max = opts.max ?? MAX_HASH_REMATCH
  const list = Array.isArray(items) ? items : []
  const covered = new Set(
    list
      .filter((i) => i?.kind === 'nzb' && i.infoHash)
      .map((i) => String(i.infoHash).toLowerCase())
  )

  /** @type {Array<{ hash: string, prio: number }>} */
  const scored = []
  const seen = new Set()
  for (const it of list) {
    if (it?.kind === 'nzb') continue
    const hash = String(it?.infoHash || '').toLowerCase().trim()
    if (!hash || hash.length < 32 || seen.has(hash) || covered.has(hash)) continue
    if ((Number(it.seeders) || 0) > 0) continue
    seen.add(hash)
    let prio = 0
    if (it.seadexBest) prio = 3
    else if (it.seadex || it.host === 'seadex') prio = 2
    else if (it.trusted) prio = 1
    scored.push({ hash, prio })
  }
  scored.sort((a, b) => b.prio - a.prio)
  return scored.slice(0, max).map((s) => s.hash)
}
