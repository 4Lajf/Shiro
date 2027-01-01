import net from 'node:net'
import { lookup as dnsLookup } from 'node:dns/promises'
import { hostKind, isPublicAddress, plainHost, readAddress } from '../../../../common/modules/netAddress.js'

export const canonicalHost = plainHost

/** This device: also by an address that leads to it (0.0.0.0), and by none at all. */
const isLoopbackAddr = (host) => [null, 'loopback', 'unspecified'].includes(hostKind(host))

/** An address no media server has: link-local ones, where cloud services keep their keys, and the IPv6 ranges of no server. */
const isUnusableAddr = (host) => {
  const kind = hostKind(host)
  return kind === 'link-local' || (kind === 'reserved' && plainHost(host).includes(':') && !readAddress(host)?.carrier)
}

/**
 * Resolve the host of a media server and say what kind of address it is: 'public', 'private', 'loopback', 'blocked' or 'error'.
 * `addrs` are the addresses of that kind, the only ones the request may connect to: each is tried until one answers (`localhost` is
 * often `::1` first, where a server on IPv4 does not listen). `addr` is the first of them.
 */
export const resolveClassifiedHopAddress = async (hostname, lookupImpl = dnsLookup) => {
  const bare = canonicalHost(hostname)
  if (!bare || isUnusableAddr(bare)) return { kind: 'blocked', error: 'Blocked link-local or invalid address' }
  const ipFamily = net.isIP(bare)
  if (ipFamily) {
    const addr = { address: bare, family: ipFamily }
    return { kind: isLoopbackAddr(bare) ? 'loopback' : !isPublicAddress(bare) ? 'private' : 'public', addr, addrs: [addr] }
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
  const reachable = addrs.filter((a) => a?.address && !isUnusableAddr(a.address))
  if (!reachable.length) return { kind: 'blocked', error: 'Blocked link-local network address' }
  const loopback = reachable.filter((a) => isLoopbackAddr(a.address))
  if (loopback.length && !syntacticallyLoopback) {
    return { kind: 'blocked', error: 'Blocked hostname resolving to loopback address' }
  }
  const atHome = reachable.filter((a) => !isPublicAddress(a.address))
  const kind = loopback.length ? 'loopback' : atHome.length ? 'private' : 'public'
  const allowed = (loopback.length ? loopback : atHome.length ? atHome : reachable)
    .map((a) => ({ address: a.address, family: a.family || net.isIP(a.address) || 4 }))
  return { kind, addr: allowed[0], addrs: allowed }
}
