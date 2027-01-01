/**
 * How a candidate row becomes something a torrent client can actually accept.
 *
 * Split out of `enqueue.js` because it is pure string work with no side effects, while
 * that module reaches the cache, the settings store and the toast helper. Anything that
 * only needs to name a torrent — the modal's result mapping, a probe — should not have to
 * drag the whole download pipeline (and, under Node, an `indexedDB` that does not exist)
 * into its module graph.
 */

import isPrivateAddress from '@rockinchaos/private-ip'
import { parse as parseHostName } from 'tldts'
import { OWN_NETWORK_NAME } from '../../homeNames.js'

/**
 * True only for public internet hostnames (rejects loopback, RFC1918, link-local, Tailscale/CGNAT,
 * IPv4-mapped/NAT64/6to4/Teredo IPv6, single-label names, and non-ICANN local TLDs).
 * @param {unknown} hostname
 * @returns {boolean}
 */
export function isPublicMetadataHost (hostname) {
  const written = String(hostname || '').trim().toLowerCase()
  if (!written || /^[\d.]+\.$/.test(written)) return false
  let host = written.replace(/\.+$/, '')
  if (!host) return false
  try { host = new URL(`http://${host}`).hostname.replace(/\.+$/, '') } catch { return false }
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1)
  if (isPrivateAddress(host)) return false
  if (/^(::ffff:|::ffff:0:|::|64:ff9b::)[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(host)) return false
  if (/^64:ff9b:1:/.test(host) || /^fe[c-f][0-9a-f]:/.test(host) || /^2001:0?:/.test(host) || /^2002:/.test(host)) return false
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    const [a, b] = host.split('.').map(Number)
    if (a === 0 || (a === 100 && b >= 64 && b <= 127) || a >= 224) return false
    return true
  }
  if (host.includes(':')) return true
  if (!host.includes('.') || OWN_NETWORK_NAME.test(host)) return false
  return parseHostName(host).isIcann === true
}

/**
 * Whether a URL is a direct, immutable torrent-metadata endpoint on a public internet host.
 *
 * Keep this deliberately narrower than a generic download URL: a browser/download page is
 * not a bencoded torrent. AnimeTosho uses `/download/<id>/torrent`, while Nyaa uses both
 * `/download/<id>` and `/download/<id>.torrent`; all three are actual metadata endpoints.
 * Centralising the rule prevents the benchmark from calling a release unavailable when the
 * application can queue the exact same URL.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isHttpTorrentMetadataUrl (value) {
  const link = String(value || '').trim()
  if (!/^https?:\/\//i.test(link)) return false
  let url
  try { url = new URL(link) } catch { return false }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  if (url.username || url.password) return false
  if (!isPublicMetadataHost(url.hostname)) return false
  if (/\.torrent$/i.test(url.pathname)) return true
  const host = url.hostname.toLowerCase().replace(/^www\./, '')
  if ((host === 'nyaa.si' || host === 'sukebei.nyaa.si') && /^\/download\/\d+\/?$/i.test(url.pathname)) return true
  if ((host === 'animetosho.net' || host === 'animetosho.xyz' || host === 'animetosho.org') && /^\/download\/\d+\/torrent\/?$/i.test(url.pathname)) return true
  return false
}

/**
 * The selected swarm's v1 identity.  Index rows normally carry `infoHash`, but a legacy
 * magnet-only row may retain its literal btih only in its link/guid.  Treat that as a
 * recoverable identity only when the explicit field is absent; an explicit malformed hash
 * is contradictory evidence, not permission to guess a different swarm from a URL.
 *
 * This is intentionally hexadecimal-v1 only.  The direct metadata and worker guards bind
 * Shiro's AutoGrab path to the SHA-1 `info` dictionary, so base32 and v2-only magnets stay
 * unproven rather than being coerced through a lossy conversion.
 *
 * @param {import('./types.js').NyaaItem | any} item
 * @returns {string | null}
 */
export function selectedTorrentV1InfoHash (item) {
  const explicit = String(item?.infoHash || '').trim()
  if (explicit) return /^[a-f0-9]{40}$/i.test(explicit) ? explicit.toLowerCase() : null
  for (const value of [item?.link, item?.guid, item?.magnet, item?.magnetURI]) {
    const match = String(value || '').match(/[?&]xt=urn:btih:([a-f0-9]{40})(?:[&#]|$)/i)
    if (match) return match[1].toLowerCase()
  }
  return null
}

/** @param {unknown} value */
function nyaaViewTorrentMetadataUrl (value) {
  const match = String(value || '').trim().match(/^(https?:\/\/(?:www\.)?(?:sukebei\.)?nyaa\.si)\/view\/(\d+)(?:[?#].*)?$/i)
  return match ? `${match[1]}/download/${match[2]}.torrent` : ''
}

/**
 * Every direct `.torrent` endpoint carried by one merged index row, in preference order.
 *
 * A hash merge can retain a Nyaa download URL plus an AnimeTosho mirror.  Trying only the
 * first one makes a transient or stale mirror look like a release failure even though the
 * same immutable swarm still has another directly verifiable metadata path.  This returns
 * URLs only; callers must still parse the bytes and bind their info hash before staging.
 *
 * @param {import('./types.js').NyaaItem | any} item
 * @returns {string[]}
 */
export function directTorrentMetadataUrls (item) {
  const urls = []
  const seen = new Set()
  const addDirect = (value) => {
    const url = String(value || '').trim()
    const key = url.toLowerCase()
    if (!url || seen.has(key) || !isHttpTorrentMetadataUrl(url)) return
    seen.add(key)
    urls.push(url)
  }
  const add = (value) => {
    addDirect(value)
    // Nyaa's view id deterministically names its immutable metadata endpoint. It is not
    // trusted merely because the URL is predictable: the resolver still parses the bytes
    // and requires the picked row's info hash before it can stage anything.
    addDirect(nyaaViewTorrentMetadataUrl(value))
  }
  add(item?.link)
  add(item?.toshoUrl)
  add(item?.nyaaUrl)
  add(item?.guid)
  for (const mirror of Array.isArray(item?.mirrors) ? item.mirrors : []) add(mirror?.url)
  return urls
}

/**
 * Prefer direct HTTP torrent metadata (same path as stock "Queue for Download").
 * Magnets need peer metadata and often never appear in staging within STAGE_WAIT_MS.
 * @param {import('./types.js').NyaaItem} item
 * @param {string[]} [trackers]
 */
export function normalizeTorrentId (item, trackers = []) {
  const directUrl = directTorrentMetadataUrls(item)[0]
  if (directUrl) return directUrl
  const link = String(item?.link || '').trim()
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
