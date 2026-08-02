/**
 * How a candidate row becomes something a torrent client can actually accept.
 *
 * Split out of `enqueue.js` because it is pure string work with no side effects, while
 * that module reaches the cache, the settings store and the toast helper. Anything that
 * only needs to name a torrent — the modal's result mapping, a probe — should not have to
 * drag the whole download pipeline (and, under Node, an `indexedDB` that does not exist)
 * into its module graph.
 */

/**
 * Prefer Nyaa HTTP .torrent URLs (same path as stock "Queue for Download").
 * Magnets need peer metadata and often never appear in staging within STAGE_WAIT_MS.
 * @param {import('./types.js').NyaaItem} item
 * @param {string[]} [trackers]
 */
export function normalizeTorrentId (item, trackers = []) {
  const link = String(item?.link || '').trim()
  // Nyaa RSS link is typically https://nyaa.si/download/<id>.torrent
  if (link && (/\.torrent(\?|#|$)/i.test(link) || /\/download\/\d+/i.test(link))) {
    return link
  }
  const hash = String(item?.infoHash || '').trim()
  if (hash) {
    let magnet = `magnet:?xt=urn:btih:${hash}`
    const name = String(item?.title || '').trim()
    if (name) magnet += `&dn=${encodeURIComponent(name)}`
    for (const tr of trackers) {
      if (tr) magnet += `&tr=${encodeURIComponent(tr)}`
    }
    return magnet
  }
  if (link) return link
  return ''
}
