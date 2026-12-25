/** Names that only a home or office network answers: `nas.local`, `pc.fritz.box`. Without the dot some of them have at their end. */
export const OWN_NETWORK_NAME = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|home\.arpa|fritz\.box)$/

/**
 * Whether a server is this device or one at home, where "http" is good enough: an address of a home network or Tailscale, a name only such
 * a network answers, or one without a dot (`nas`).
 * @param {unknown} hostname as `new URL` gives it
 */
export function isHomeHost (hostname) {
  const name = String(hostname || '').trim().replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  const [, high, low] = /^::ffff:([\da-f]{1,4}):([\da-f]{1,4})$/.exec(name) || [] // an IPv4 address written as one of IPv6
  if (high) return isHomeHost([high, low].flatMap((part) => [parseInt(part, 16) >> 8, parseInt(part, 16) & 255]).join('.'))
  if (name.includes(':')) return name === '::1' || /^(?:f[cd][\da-f]{2}|fe[89ab][\da-f]):/.test(name)
  const [, a, b] = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(name)?.map(Number) || []
  if (a !== undefined) return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
  return /^[a-z\d](?:[\w-]*[a-z\d])?$/.test(name) || OWN_NETWORK_NAME.test(name) || /[a-z\d]\.ts\.net$/.test(name)
}

/**
 * The address of a private index server as it is used, or nothing when it cannot be: "https" anywhere, "http" only at home. The path can
 * be its key and stays. A key in the query would be lost, as other paths are put behind the address.
 * @param {unknown} raw
 * @returns {string}
 */
export function usableIndexUrl (raw) {
  try {
    const url = new URL(String(raw || '').trim())
    if (url.username || url.password || url.search) return ''
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isHomeHost(url.hostname))) return ''
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
  } catch { return '' }
}
