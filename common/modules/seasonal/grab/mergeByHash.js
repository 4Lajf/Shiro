import { sizeToBytes } from './rankCandidates.js'

/** True when this row's seeder count came from (or is attributable to) a live Nyaa listing. */
function isNyaaSeederSource (it) {
  if (!it) return false
  if (String(it.host || '').toLowerCase() === 'nyaa') return true
  const link = String(it.link || it.guid || '')
  return /(?:^|\.)nyaa\.si\//i.test(link)
}

/**
 * Prefer live Nyaa seeder counts over AnimeTosho's cached figures.
 *
 * AT routinely reports decades-old "complete" counts (Devil S2 = 198 while Nyaa shows 0).
 * `Math.max` used to keep those ghosts alive in ranking. When either side is Nyaa, that
 * side wins — including an explicit 0. Non-Nyaa rows still take max among measured values;
 * `null` means unmeasured and never invents a number.
 * @param {import('./types.js').NyaaItem} prev
 * @param {import('./types.js').NyaaItem} it
 * @returns {number | null | undefined}
 */
export function mergeSeeders (prev, it) {
  const prevNyaa = isNyaaSeederSource(prev)
  const itNyaa = isNyaaSeederSource(it)
  if (prevNyaa && !itNyaa) return prev.seeders
  if (itNyaa && !prevNyaa) return it.seeders
  if (prev.seeders == null) return it.seeders
  if (it.seeders == null) return prev.seeders
  return Math.max(Number(prev.seeders) || 0, Number(it.seeders) || 0)
}

/**
 * Collapse two indexer lists so the same torrent is one row, carrying the better swarm
 * count, link, and trust. AutoGrab and the modal both need this: concatenating hosts
 * leaves an AnimeTosho copy at `seeders: null` beside the Nyaa twin with 202.
 *
 * @param {import('./types.js').NyaaItem[]} a
 * @param {import('./types.js').NyaaItem[]} b
 */
export function mergeByHash (a, b) {
  const map = new Map()
  const isHttpTorrent = (link) => {
    const id = String(link || '')
    return /^https?:\/\//i.test(id) && (/\.torrent(\?|#|$)/i.test(id) || /\/download\/\d+/i.test(id))
  }
  const isMagnet = (link) => /^magnet:/i.test(String(link || ''))
  for (const it of [...(a || []), ...(b || [])]) {
    const kind = it.kind || 'torrent'
    const key = `${kind}:${it.infoHash || it.guid || it.link || it.title}`
    const prev = map.get(key)
    if (!prev) {
      map.set(key, it)
      continue
    }
    // Prefer an HTTP .torrent URL over a magnet — magnets need a metadata round-trip
    // that often times out on thin/old swarms (AnimeTosho-only HorribleSubs/ASW rows).
    let link = it.link || prev.link
    if (isHttpTorrent(prev.link) && isMagnet(it.link)) link = prev.link
    else if (isHttpTorrent(it.link)) link = it.link
    else if (isHttpTorrent(prev.link)) link = prev.link
    const seeders = mergeSeeders(prev, it)
    /**
     * Size follows the title that survives the merge, not whichever number is bigger.
     *
     * `{...prev, ...it}` below means `it`'s title wins, so `it`'s size is the one that
     * describes the merged row. Taking the larger instead paired a SeaDex row naming a
     * single episode with the Nyaa row's whole-pack byte count — the two feeds agree on
     * the infohash and disagree on what the row *is*, and the gate then read a 1.4 GB
     * episode as an 86 GiB one.
     *
     * Falling back to `prev` when `it` is unmeasured is the original reason this branch
     * exists: a SeaDex `size: ''` used to spread over a Nyaa row that already had one and
     * turn the merge unknown.
     */
    const size = sizeToBytes(it.size) > 0 ? it.size : (prev.size || it.size || '')
    const queryRoles = [...new Set([
      ...(Array.isArray(prev.queryRoles) ? prev.queryRoles : []),
      ...(Array.isArray(it.queryRoles) ? it.queryRoles : [])
    ])]
    // Keep richer row
    map.set(key, {
      ...prev,
      ...it,
      link,
      seeders,
      size,
      ...(queryRoles.length ? { queryRoles } : {}),
      /**
       * Trust is a property of the release, never of the route that found it.
       *
       * Only `/json/v1/*` publishes `ddl_mirrors`; the flat `?q=`/`?eid=` API omits the
       * field entirely, so the same release scores 3 from one endpoint and 1 from the
       * other. Without the max, whichever row happened to be merged second decided — and
       * since `trusted` below is OR'd, a row could come out `trusted: true` carrying
       * `trustLevel: 1`, which is incoherent for anything reading the ladder.
       *
       * Taking the highest is sound because absence of the field means the endpoint did
       * not report mirrors, not that the release has none.
       */
      trustLevel: Math.max(Number(prev.trustLevel) || 0, Number(it.trustLevel) || 0),
      trusted: !!(prev.trusted || it.trusted),
      seadex: !!(prev.seadex || it.seadex),
      seadexBest: !!(prev.seadexBest || it.seadexBest),
      nzbUrl: it.nzbUrl || prev.nzbUrl
    })
  }
  return [...map.values()]
}
