/**
 * Recorded-trace support for the dropped extended sources (TsukiHime, Torrentio). Report only.
 *
 * The app no longer asks either source (owner, 2026-10-31: "so drop tsukihime and torrentio"), so no
 * trace recorded from profile v46 on names them. Traces recorded under earlier profiles do, and the report
 * reads them exactly as it did when they were recorded: their search requests count toward source health,
 * their rows trace to their requests, and a TsukiHime 404 that its typed route control proved to be the
 * API's "not indexed" answer is no source failure. The functions below are the shipped ones (providerHealth.js,
 * tsukihimeParse.js, tsukihimeResponse.js at b40cbdd7), kept here so the app carries none of it.
 */

/** Search methods only the dropped extended sources answered. */
export const LEGACY_EXTENDED_SEARCH_METHODS = Object.freeze(['searchTorrentio', 'searchTsukihime'])
/** Host id of each dropped source, by its search method. */
export const LEGACY_EXTENDED_HOSTS = Object.freeze({ torrentio: 'searchTorrentio', tsukihime: 'searchTsukihime' })

function invalidTsukihimeResponse (kind) {
  const error = new Error(`invalid_tsukihime_${kind}_response`)
  error.code = 'INVALID_PROVIDER_RESPONSE'
  throw error
}

function hasExplicitError (payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false
  if (payload.ok === false || payload.success === false) return true
  for (const key of ['error', 'errors']) {
    if (!Object.prototype.hasOwnProperty.call(payload, key)) continue
    const value = payload[key]
    if (value != null && value !== false && value !== '' &&
        (!Array.isArray(value) || value.length > 0)) return true
  }
  return false
}

/** Validate an id-lookup response and return its positive internal id, or an explicit miss. */
function tsukihimeLookupId (payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || hasExplicitError(payload)) {
    return invalidTsukihimeResponse('lookup')
  }
  const id = Number(payload.id ?? payload.data?.id)
  if (Number.isSafeInteger(id) && id > 0) return id
  if (Object.prototype.hasOwnProperty.call(payload, 'data') && payload.data == null) return null
  return invalidTsukihimeResponse('lookup')
}

/** Validate a search/episode response and return only its documented torrent row array. */
function tsukihimeTorrentRows (payload) {
  if (Array.isArray(payload)) {
    if (payload.some((row) => !row || typeof row !== 'object' || Array.isArray(row) ||
      !(row.btih || row.info_hash || row.hash || row.name || row.title))) {
      return invalidTsukihimeResponse('torrents')
    }
    return payload
  }
  if (!payload || typeof payload !== 'object' || hasExplicitError(payload)) {
    return invalidTsukihimeResponse('torrents')
  }
  for (const key of ['torrents', 'results', 'data']) {
    if (!Object.prototype.hasOwnProperty.call(payload, key)) continue
    const value = payload[key]
    if (Array.isArray(value)) return tsukihimeTorrentRows(value)
    if (value == null) return []
    if (key === 'data' && typeof value === 'object') {
      if (Object.keys(value).length === 0) return []
      return tsukihimeTorrentRows(value)
    }
    return invalidTsukihimeResponse('torrents')
  }
  return invalidTsukihimeResponse('torrents')
}

/** The TsukiHime route family a URL belongs to, or null. */
export function tsukihimeRoute (rawUrl) {
  try {
    const url = new URL(rawUrl)
    if (url.origin !== 'https://api.tsukihime.org') return null
    if (/^\/v1\/animes\/anilist\/\d+$/.test(url.pathname)) return 'anilist'
    if (/^\/v1\/animes\/anidb\/\d+$/.test(url.pathname)) return 'anidb'
    if (/^\/v1\/animes\/\d+\/episodes\/\d+$/.test(url.pathname)) return 'episode'
  } catch {}
  return null
}

/** The API's path-specific "not indexed" 404, admitted only beside a valid same-route control. */
export function tsukihimeSemantic404 (url, status, text, control) {
  const route = tsukihimeRoute(url)
  if (status !== 404 || !route || !control || control.route !== route || control.valid !== true) return false
  try {
    const body = JSON.parse(text)
    return Object.keys(body).length === 1 && body.detail === `Tsukihime API Error: URL '/api${new URL(url).pathname}' does not exist.`
  } catch { return false }
}

/** A recorded same-route control answer that proves the route was serving at the time. */
export function validTsukihimeRouteProof (proof, now = Date.now()) {
  if (!proof || proof.status !== 200 || !Number.isFinite(proof.at) || now < proof.at || now - proof.at > 300_000 ||
      tsukihimeRoute(proof.url) !== proof.route || typeof proof.body !== 'string' || proof.body.length > 2 * 1024 * 1024) return false
  try {
    const body = JSON.parse(proof.body)
    if (proof.route !== 'episode') return !!tsukihimeLookupId(body)
    tsukihimeTorrentRows(body)
    return true
  } catch { return false }
}
