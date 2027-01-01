import net from 'node:net'
import { lookup as dnsLookup } from 'node:dns/promises'
import { isPrivateOrReservedIp } from '../extensionFetch.js'

export const canonicalHost = (hostname) => String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '')
const unwrapIpv4FromIpv6 = (h) => {
  const dotted = /^(?:::(?:ffff:(?:0:)?)?|64:ff9b::|(?:0{1,4}:){5}ffff:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(h)
  if (dotted) return dotted[1]
  const hex = /^(?:::(?:ffff:(?:0:)?)?|64:ff9b::|(?:0{1,4}:){5}ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h)
  if (hex) {
    const hi = parseInt(hex[1], 16)
    const lo = parseInt(hex[2], 16)
    return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`
  }
  const sixToFour = /^2002:([0-9a-f]{1,4}):([0-9a-f]{1,4})(?::|$)/.exec(h)
  if (sixToFour) {
    const hi = parseInt(sixToFour[1], 16)
    const lo = parseInt(sixToFour[2], 16)
    return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`
  }
  return ''
}
const isLoopbackAddr = (ip) => {
  const h = canonicalHost(ip)
  if (!h) return true
  if (h === 'localhost' || h.endsWith('.localhost') || h === '::1' || h === '::' || h === '0.0.0.0') return true
  if (/^(?:0{1,4}:){7}0{1,3}[01]$/.test(h)) return true
  const unwrapped = unwrapIpv4FromIpv6(h)
  if (unwrapped) return isLoopbackAddr(unwrapped)
  return /^127\./.test(h) || /^0\./.test(h)
}
const isLinkLocalAddr = (ip) => {
  const h = canonicalHost(ip)
  if (!h) return false
  if (/^64:ff9b:1:/i.test(h) || /^2001:0?:/i.test(h) || /^fe[89ab][0-9a-f]:/i.test(h) || /^ff[0-9a-f]{2}:/i.test(h)) return true
  const unwrapped = unwrapIpv4FromIpv6(h)
  if (unwrapped) return isLinkLocalAddr(unwrapped)
  return /^169\.254\./.test(h)
}

/**
 * Resolve the host of a media server and say what kind of address it is: 'public', 'private', 'loopback', 'blocked' or 'error'.
 * `addr` is the one address the request is then pinned to.
 */
export const resolveClassifiedHopAddress = async (hostname, lookupImpl = dnsLookup) => {
  const bare = canonicalHost(hostname)
  if (!bare || isLinkLocalAddr(bare)) return { kind: 'blocked', error: 'Blocked link-local or invalid address' }
  const ipFamily = net.isIP(bare)
  if (ipFamily) {
    if (isLoopbackAddr(bare)) return { kind: 'loopback', addr: { address: bare, family: ipFamily } }
    if (isPrivateOrReservedIp(bare)) return { kind: 'private', addr: { address: bare, family: ipFamily } }
    return { kind: 'public', addr: { address: bare, family: ipFamily } }
  }
  const syntacticallyLoopback = isLoopbackAddr(bare)
  let addrs
  try {
    addrs = await lookupImpl(bare, { all: true, verbatim: true })
  } catch (err) {
    return { kind: 'error', error: err?.message || `Could not resolve host: ${bare}` }
  }
  if (!Array.isArray(addrs) || !addrs.length) {
    return { kind: 'error', error: `Could not resolve host: ${bare}` }
  }
  // Only an address that passed is ever connected to. A PC's own name often answers with its link-local
  // addresses beside the one that works, and with a public IPv6 one beside the one at home.
  const reachable = addrs.filter((a) => a?.address && !isLinkLocalAddr(a.address))
  if (!reachable.length) return { kind: 'blocked', error: 'Blocked link-local network address' }
  const loopback = reachable.find((a) => isLoopbackAddr(a.address))
  if (loopback && !syntacticallyLoopback) {
    return { kind: 'blocked', error: 'Blocked hostname resolving to loopback address' }
  }
  const privateAddr = reachable.find((a) => isPrivateOrReservedIp(a.address))
  const chosen = loopback || privateAddr || reachable[0]
  const addr = { address: chosen.address, family: chosen.family || net.isIP(chosen.address) || 4 }
  if (loopback) return { kind: 'loopback', addr }
  if (privateAddr) return { kind: 'private', addr }
  return { kind: 'public', addr }
}
