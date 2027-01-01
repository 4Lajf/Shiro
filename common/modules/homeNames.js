import { isHomeHost } from './netAddress.js'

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
