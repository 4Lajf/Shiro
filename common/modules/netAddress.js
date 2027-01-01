/**
 * What kind of address a host is. The one place where address ranges are written down: who asks decides what it allows (an extension only
 * the public internet, a media server the home network as well), and never reads an address itself.
 *
 * Pure, without imports: the page, the extension sandbox, the engine and the built-in servers all use it. A name
 * is never looked up here; who connects has to ask again with the address the name led to. (Android has its own, RemoteDiscovery.java.)
 */

/** Names that only a home or office network answers: `nas.local`, `pc.fritz.box`. Without the dot some of them have at their end. */
const OWN_NETWORK_NAME = /(^|\.)(localhost|local|localdomain|internal|intranet|private|lan|home|corp|home\.arpa|fritz\.box)$/

/**
 * @typedef {'loopback' | 'unspecified' | 'link-local' | 'private' | 'tailscale' | 'reserved' | 'public'} AddressKind
 *   `unspecified`: 0.0.0.0 and ::, which lead to this device. `reserved`: of no server (multicast, documentation, retired ranges)
 * @typedef {'' | 'mapped' | 'nat64' | '6to4' | 'old'} Carrier how an IPv4 address is carried in an IPv6 one. `nat64`: how a network without
 *   IPv4, as many of phones are, reaches every server that has no IPv6. `old`: forms nothing uses any more
 */

/** A host without brackets, zone and the dot at its end. @param {unknown} raw */
export const plainHost = (raw) => String(raw ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0].replace(/\.+$/, '')

/** @param {string} text @returns {number[] | null} the four parts */
function readIpv4 (text) {
  const parts = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(text) ? text.split('.').map(Number) : null
  return parts?.every((part) => part <= 255) ? parts : null
}

/** @param {string} text @returns {number[] | null} the eight groups */
function readIpv6 (text) {
  const dotted = /^(.*:)([\d.]+)$/.exec(text)
  const tail = dotted && dotted[2].includes('.') ? readIpv4(dotted[2]) : null
  if (dotted && dotted[2].includes('.') && !tail) return null
  const hex = tail ? `${dotted[1]}${(tail[0] * 256 + tail[1]).toString(16)}:${(tail[2] * 256 + tail[3]).toString(16)}` : text
  const halves = hex.split('::')
  if (!hex.includes(':') || halves.length > 2) return null
  const [head, rest = []] = halves.map((half) => half ? half.split(':') : [])
  const missing = 8 - head.length - rest.length
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null
  const groups = [...head, ...Array(missing).fill('0'), ...rest]
  return groups.every((group) => /^[\da-f]{1,4}$/.test(group)) ? groups.map((group) => parseInt(group, 16)) : null
}

/** @param {number[]} parts @returns {AddressKind} */
function kindOfIpv4 ([a, b, c]) {
  if (a === 0) return 'unspecified'
  if (a === 127) return 'loopback'
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'private'
  if (a === 100 && b >= 64 && b <= 127) return 'tailscale'
  if (a === 169 && b === 254) return 'link-local' // cloud services keep their keys at one of these
  if (a >= 224 || (a === 198 && (b === 18 || b === 19))) return 'reserved'
  return RESERVED_IPV4.has(`${a}.${b}.${c}`) ? 'reserved' : 'public'
}
const RESERVED_IPV4 = new Set(['192.0.0', '192.0.2', '192.31.196', '192.52.193', '192.88.99', '192.175.48', '198.51.100', '203.0.113'])

/** @param {number[]} g @returns {{ kind: AddressKind, carrier: Carrier }} */
function readIpv6Kind (g) {
  const carried = (/** @type {number} */ high, /** @type {number} */ low, /** @type {Carrier} */ carrier) => ({ kind: kindOfIpv4([high >> 8, high & 255, low >> 8, low & 255]), carrier })
  const own = (/** @type {AddressKind} */ kind) => ({ kind, carrier: /** @type {Carrier} */ ('') })
  const startsWith = (/** @type {number[]} */ ...groups) => groups.every((group, i) => g[i] === group)
  if (startsWith(0, 0, 0, 0, 0, 0, 0) && g[7] <= 1) return own(g[7] ? 'loopback' : 'unspecified')
  if (startsWith(0, 0, 0, 0, 0, 0xffff)) return carried(g[6], g[7], 'mapped')
  if (startsWith(0x64, 0xff9b, 0, 0, 0, 0)) return carried(g[6], g[7], 'nat64')
  if (startsWith(0, 0, 0, 0, 0xffff, 0) || startsWith(0, 0, 0, 0, 0, 0)) return carried(g[6], g[7], 'old')
  if (g[0] === 0x2002) return carried(g[1], g[2], '6to4')
  if ((g[0] & 0xfe00) === 0xfc00) return own('private')
  if ((g[0] & 0xffc0) === 0xfe80) return own('link-local')
  const isReserved = (g[0] & 0xff00) === 0xff00 || (g[0] & 0xffc0) === 0xfec0 || // multicast, the old site-local range
    startsWith(0x64, 0xff9b, 1) || startsWith(0x100, 0, 0, 0) || // a network's own NAT64, discard-only
    startsWith(0x2001, 0) || startsWith(0x2001, 0xdb8) || (g[0] === 0x2001 && (g[1] & 0xfff0) === 0x20) // Teredo, documentation, ORCHID
  return own(isReserved ? 'reserved' : 'public')
}

/**
 * What a numeric address is; null for a name.
 * @param {unknown} raw with or without the brackets of an IPv6 address
 * @returns {{ kind: AddressKind, carrier: Carrier } | null}
 */
export function readAddress (raw) {
  const text = plainHost(raw)
  const ipv4 = readIpv4(text)
  if (ipv4) return { kind: kindOfIpv4(ipv4), carrier: '' }
  const ipv6 = readIpv6(text)
  return ipv6 && readIpv6Kind(ipv6)
}

/**
 * Whether a numeric address is one of the public internet, and reached as it is written. Not so an address that stands for an IPv4 one
 * behind a translator: which it leads to is the network's to say.
 * @param {unknown} raw
 */
export function isPublicAddress (raw) {
  const address = readAddress(raw)
  return address?.kind === 'public' && isReachedAsWritten(address)
}

/**
 * Whether an address that a public name was looked up to is one of the internet. More than a written one may be: `nat64` is how a network
 * without IPv4 reaches a server, and a VPN or proxy app (Clash, sing-box) answers every name with one of 198.18.0.0/15, which it then carries
 * to the server of that name. No home network uses that range.
 * @param {unknown} address
 */
export function isPublicDestination (address) {
  const { kind, carrier } = readAddress(address) || {}
  return isPublicAddress(address) || (kind === 'public' && carrier === 'nat64') || /^198\.1[89]\.\d+\.\d+$/.test(plainHost(address))
}

/** @param {{ carrier: Carrier } | null} address null for a name */
const isReachedAsWritten = (address) => !address || address.carrier === '' || address.carrier === 'mapped'

/**
 * What kind of host it is, by its address or its name; null for none. A name counts as `private` when only a home or office network answers it
 * (`nas.local`, `router`), and as `public` otherwise, wherever it leads.
 * @param {unknown} raw
 * @returns {AddressKind | null}
 */
export function hostKind (raw) {
  let host = plainHost(raw)
  // An address written as one number, in hex or in fewer parts is read the way the web reads it: `2130706433` is 127.0.0.1.
  if (/^(?:0x[\da-f]*|\d+)(?:\.(?:0x[\da-f]*|\d+))*$/.test(host)) {
    try { host = plainHost(new URL(`http://${host}`).hostname) } catch { return 'reserved' }
  }
  if (!host) return null
  const address = readAddress(host)
  if (address) return address.kind
  if (host.includes(':')) return 'reserved' // no address, and no name either
  if (host === 'localhost' || host.endsWith('.localhost')) return 'loopback'
  if (/[a-z\d]\.ts\.net$/.test(host)) return 'tailscale'
  if (OWN_NETWORK_NAME.test(host)) return 'private'
  if (host.includes('.')) return 'public'
  return /^[a-z\d](?:[\w-]*[a-z\d])?$/.test(host) ? 'private' : 'reserved' // `nas`; no computer is called `-`
}

/**
 * Whether a host is open to everybody: a public address, or a name that is not one of a home network. (With its list of endings,
 * `isPublicInternetHost` in publicHost.js tells more of a name.)
 * @param {unknown} raw
 */
export const isPublicHost = (raw) => readAddress(raw) ? isPublicAddress(raw) : hostKind(raw) === 'public'

/** @type {ReadonlySet<AddressKind | null>} */
const AT_HOME = new Set(['loopback', 'link-local', 'private', 'tailscale'])

/**
 * Whether a host is this device or one of the viewer's own network, Tailscale included: where "http" is good enough, and where the
 * internet does not reach. Not so an address that only carries one of them inside: nothing at home is reached by it.
 * @param {unknown} raw
 */
export const isHomeHost = (raw) => AT_HOME.has(hostKind(raw)) && isReachedAsWritten(readAddress(raw))

/** Whether a host is this device. @param {unknown} raw */
export const isLoopbackHost = (raw) => hostKind(raw) === 'loopback'

/** The host of a web address, '' when it is none. @param {unknown} url */
export function hostOfUrl (url) {
  try {
    const { protocol, hostname } = new URL(String(url ?? '').trim())
    return protocol === 'http:' || protocol === 'https:' ? plainHost(hostname) : ''
  } catch {
    return ''
  }
}
