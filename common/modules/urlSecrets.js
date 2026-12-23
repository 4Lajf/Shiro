/**
 * Private addresses that carry their key in the path (`https://index.example/<key>/health.json`, a tracker's
 * `/<passkey>/announce`, the paired PC's `/remote/v1/index/<key>`). Whoever sees such an address can use it, so it is
 * treated like a password wherever settings or log lines leave the app. Pure, no imports.
 */
// An address inside another one is percent-encoded (once or more), and JSON may write its slashes as "\/".
const LINK = /(?:https?|wss?|udp)(?::|%(?:25)*3A)(?:\\?\/|%(?:25)*2F){2}[^\s"'<>`]+/gi
const SEGMENT = /(\/|%(?:25)*2F)([A-Za-z0-9_-]{32,})(?![A-Za-z0-9_-])/gi
// The id of a gist names a public page, it opens nothing else; extensions are installed from there.
const PUBLIC_IDS = /^https?:\/\/gist\.github(?:usercontent)?\.com\//i

/**
 * Random keys mix letters, digits and capitals all along; titles in an address are words split by dashes. A plain 40-digit hash is
 * a public torrent id.
 */
function looksLikeKey (segment) {
  if (/^[0-9a-f]{40}$/i.test(segment)) return false
  if (segment.split(/[-_]+/).some((run) => run.length >= 12 && /\d/.test(run) && /[a-z]/i.test(run))) return true
  return (segment.match(/[a-z](?=[A-Z\d])|[A-Z](?=\d)|\d(?=[A-Za-z])/g) || []).length >= 4
}

/**
 * @param {string} text
 * @param {string} [put] what stands in place of the key
 */
export function hideUrlPathKeys (text, put = '(hidden)') {
  return text.replace(LINK, (url) => (PUBLIC_IDS.test(url) ? url : url.replace(SEGMENT, (all, slash, segment) => (looksLikeKey(segment) ? slash + put : all))))
}

/** @param {unknown} value */
export function hasUrlPathKey (value) {
  return typeof value === 'string' && hideUrlPathKeys(value) !== value
}

// Settings that hold a search index address (`indexUrl`, `releaseIndexUrl`, whatever an extension calls its own). The whole
// path of such an address can be the key, whatever it looks like.
const INDEX_ADDRESS = /index/i

/**
 * Whether a setting holds an address that works like a password.
 * @param {string} key the setting's name
 * @param {unknown} value
 */
export function isPrivateAddress (key, value) {
  if (typeof value !== 'string') return false
  if (hasUrlPathKey(value)) return true
  return INDEX_ADDRESS.test(key) && /^https?:\/\/[^/?#]+\/[^/?#]/i.test(value.trim())
}

/** The server of an address and nothing else of it: no sign-in, path or query. @param {unknown} url */
export function addressHost (url) {
  try { return new URL(String(url).trim()).host } catch { return '' }
}
