/**
 * Whether a host is one of the public internet: a public address, or a name whose ending is one of the internet's own (.org, .co.uk), which
 * `my.router` or `x.svc` have not. Apart from netAddress.js for its list of endings, which the extension sandbox and the players do without.
 */
import { parse } from 'tldts'
import { isPublicHost, plainHost, readAddress } from './netAddress.js'

/** @param {unknown} hostname as it is written in an address, or as `new URL` gives it */
export function isPublicInternetHost (hostname) {
  const written = String(hostname || '').trim()
  // An address in numbers with a dot at its end, or one of IPv4 inside one of IPv6: no server is written like that.
  if (/^[\d.]+\.$/.test(written) || readAddress(written)?.carrier || !isPublicHost(written)) return false
  return !!readAddress(written) || parse(plainHost(written)).isIcann === true
}
