import os from 'node:os'

/**
 * Pure network address helpers for the embedded local index server.
 * Detects Tailscale CGNAT IPv4 (100.64.0.0/10) and private LAN IPv4 interfaces
 * so the server can bind safely to localhost + Tailscale without exposing to public Wi-Fi.
 */

const TAILSCALE_IFACE_RX = /tailscale|utun|wg/i
const VIRTUAL_LAN_IFACE_RX = /virtualbox|vmware|vbox|vethernet|wsl|docker|hyper-v|loopback|tailscale|zerotier/i

/**
 * True when `ip` is an IPv4 address in Tailscale's CGNAT block (100.64.0.0/10).
 * @param {string} ip
 * @returns {boolean}
 */
export function isTailscaleIPv4 (ip) {
  const parts = String(ip || '').trim().split('.')
  if (parts.length !== 4) return false
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : -1))
  if (nums.some((n) => n < 0 || n > 255)) return false
  return nums[0] === 100 && nums[1] >= 64 && nums[1] <= 127
}

/**
 * True when `ip` is an RFC 1918 private LAN IPv4 address.
 * @param {string} ip
 * @returns {boolean}
 */
export function isPrivateLanIPv4 (ip) {
  const parts = String(ip || '').trim().split('.')
  if (parts.length !== 4) return false
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : -1))
  if (nums.some((n) => n < 0 || n > 255)) return false
  if (nums[0] === 10) return true
  if (nums[0] === 172 && nums[1] >= 16 && nums[1] <= 31) return true
  if (nums[0] === 192 && nums[1] === 168) return true
  return false
}

/**
 * Validate and clamp a TCP port for local binding.
 * @param {unknown} port
 * @param {number} [fallback=8787]
 * @returns {number}
 */
export function sanitizePort (port, fallback = 8787) {
  const n = Number(port)
  if (Number.isInteger(n) && n >= 1024 && n <= 65535) return n
  return fallback
}

/**
 * Normalize expose mode.
 * - `'local'`: bind only to 127.0.0.1
 * - `'tailscale'`: bind to 127.0.0.1 + detected Tailscale IPv4 (safe on public Wi-Fi)
 * - `'lan'`: bind to 0.0.0.0 (localhost + LAN + Tailscale)
 * @param {unknown} mode
 * @returns {'local' | 'tailscale' | 'lan'}
 */
export function sanitizeExposeMode (mode) {
  if (mode === 'tailscale' || mode === 'lan' || mode === 'local') return mode
  return 'local'
}

/**
 * Inspect OS network interfaces and pick the active Tailscale IPv4 and primary LAN IPv4.
 * @param {NodeJS.Dict<os.NetworkInterfaceInfo[]>} [interfaces]
 * @returns {{
 *   tailscaleIp: string | null,
 *   tailscaleInterface: string | null,
 *   lanIp: string | null,
 *   lanInterface: string | null
 * }}
 */
export function detectNetworkAddresses (interfaces = os.networkInterfaces()) {
  const tsCandidates = []
  const lanCandidates = []

  for (const [name, list] of Object.entries(interfaces || {})) {
    if (!Array.isArray(list)) continue
    for (const info of list) {
      if (!info || info.internal) continue
      const family = typeof info.family === 'string' ? info.family : (info.family === 4 ? 'IPv4' : '')
      if (family !== 'IPv4') continue
      const addr = String(info.address || '').trim()
      if (!addr) continue
      if (isTailscaleIPv4(addr)) {
        tsCandidates.push({
          name,
          address: addr,
          score: TAILSCALE_IFACE_RX.test(name) ? 2 : 1
        })
      } else if (isPrivateLanIPv4(addr)) {
        const isVirtual = VIRTUAL_LAN_IFACE_RX.test(name) || addr.startsWith('192.168.56.')
        lanCandidates.push({
          name,
          address: addr,
          score: isVirtual ? 0 : (addr.startsWith('192.168.') ? 3 : 2)
        })
      }
    }
  }

  tsCandidates.sort((a, b) => b.score - a.score)
  lanCandidates.sort((a, b) => b.score - a.score)

  return {
    tailscaleIp: tsCandidates[0]?.address || null,
    tailscaleInterface: tsCandidates[0]?.name || null,
    lanIp: lanCandidates[0]?.address || null,
    lanInterface: lanCandidates[0]?.name || null
  }
}

/**
 * Compute human-readable local / Tailscale / LAN base URLs for a running server.
 * @param {{
 *   port: number,
 *   tailscaleIp?: string | null,
 *   lanIp?: string | null,
 *   exposeMode?: 'local' | 'tailscale' | 'lan',
 *   tailscaleAttached?: boolean
 * }} opts
 */
export function buildServerUrls ({ port, tailscaleIp = null, lanIp = null, exposeMode = 'local', tailscaleAttached = false }) {
  const p = sanitizePort(port)
  const localUrl = `http://127.0.0.1:${p}`
  const tailscaleUrl = tailscaleIp && (exposeMode === 'lan' || (exposeMode === 'tailscale' && tailscaleAttached))
    ? `http://${tailscaleIp}:${p}`
    : (tailscaleIp ? `http://${tailscaleIp}:${p}` : null)
  const lanUrl = lanIp && exposeMode === 'lan' ? `http://${lanIp}:${p}` : null
  return { localUrl, tailscaleUrl, lanUrl }
}
