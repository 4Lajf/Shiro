// App-specific torrent hand-off URL validation built on top of `torrentId.js`.
import { isHttpTorrentMetadataUrl } from './torrentId.js'

/**
 * The index server's hand-off for a release: the listing's public .torrent its pipeline delivered
 * (`answer.handoff.torrentUrl`), only when that answer delivered this same hash and the URL is an http(s) .torrent; else null.
 * @param {any} answer the episode's served answer (`releaseIndexClient` `answer(target)`)
 * @param {string} hash the selected release's v1 info hash
 * @returns {string | null}
 */
export function servedTorrentMetadataUrl (answer, hash) {
  const url = answer?.handoff?.torrentUrl
  if (!hash || String(answer?.delivered?.hash || '').toLowerCase() !== String(hash).toLowerCase()) return null
  return typeof url === 'string' && isHttpTorrentMetadataUrl(url) ? url : null
}
