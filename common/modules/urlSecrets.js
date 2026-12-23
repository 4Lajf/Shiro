/**
 * Private addresses that carry their key in the path (`https://index.example/<key>/health.json`, a tracker's
 * `/<passkey>/announce`, the paired PC's `/remote/v1/index/<key>`). Whoever sees such an address can use it, so it is
 * treated like a password wherever settings or log lines leave the app. Pure, no imports.
 */
const LINK = /https?:\/\/[^\s"'<>`]+/gi
const SEGMENT = /\/([A-Za-z0-9_-]{32,})(?=[/?#),;\]}]|$)/g

/** Random keys mix letters and digits in one long run; titles in an address are words split by dashes. A plain 40-digit hash is a public torrent id. */
function looksLikeKey (segment) {
  if (/^[0-9a-f]{40}$/i.test(segment)) return false
  return segment.split(/[-_]+/).some((run) => run.length >= 12 && /\d/.test(run) && /[a-z]/i.test(run))
}

/**
 * @param {string} text
 * @param {string} [put] what stands in place of the key
 */
export function hideUrlPathKeys (text, put = '(hidden)') {
  return text.replace(LINK, (url) => url.replace(SEGMENT, (all, segment) => (looksLikeKey(segment) ? `/${put}` : all)))
}

/** @param {unknown} value */
export function hasUrlPathKey (value) {
  return typeof value === 'string' && hideUrlPathKeys(value) !== value
}
