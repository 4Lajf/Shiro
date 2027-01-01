import os from 'node:os'
import path from 'node:path'
import dgram from 'node:dgram'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { detectNetworkAddresses, isPrivateLanIPv4 } from '../localIndex/network.js'
import { normalizeMacAddress } from '../../../../common/modules/remoteServer/protocol.js'
export { normalizeMacAddress }

const execFileAsync = promisify(execFile)

function getWindowsPowerShellPath () {
  const root = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows'
  return path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

/**
 * Build the standard 102-byte Wake-on-LAN magic packet (`6x 0xFF` + `16x MAC`).
 * @param {string} mac
 * @returns {Buffer}
 */
export function buildMagicPacket (mac) {
  const normalized = normalizeMacAddress(mac)
  if (!normalized) throw new Error('Invalid MAC address')
  const macBytes = Buffer.from(normalized.replace(/:/g, ''), 'hex')
  const packet = Buffer.alloc(102)
  packet.fill(0xff, 0, 6)
  for (let i = 0; i < 16; i++) {
    macBytes.copy(packet, 6 + i * 6)
  }
  return packet
}

/**
 * Detect the MAC address and interface name of the primary physical LAN adapter.
 * @param {NodeJS.Dict<os.NetworkInterfaceInfo[]>} [interfaces]
 * @returns {{ mac: string, interfaceName: string, lanIp: string | null }}
 */
export function detectLanMacAddress (interfaces = os.networkInterfaces()) {
  const detected = detectNetworkAddresses(interfaces)
  const preferredName = detected.lanInterface
  if (preferredName && Array.isArray(interfaces?.[preferredName])) {
    for (const info of interfaces[preferredName]) {
      const mac = normalizeMacAddress(info?.mac)
      if (mac) return { mac, interfaceName: preferredName, lanIp: detected.lanIp }
    }
  }
  for (const [name, list] of Object.entries(interfaces || {})) {
    if (!Array.isArray(list)) continue
    for (const info of list) {
      if (!info || info.internal) continue
      const family = typeof info.family === 'string' ? info.family : (info.family === 4 ? 'IPv4' : '')
      if (family !== 'IPv4' || !isPrivateLanIPv4(info.address)) continue
      const mac = normalizeMacAddress(info.mac)
      if (mac) return { mac, interfaceName: name, lanIp: info.address }
    }
  }
  return { mac: '', interfaceName: preferredName || '', lanIp: detected.lanIp }
}

/**
 * Compute IPv4 broadcast targets from local private LAN interfaces + `255.255.255.255`.
 * @param {NodeJS.Dict<os.NetworkInterfaceInfo[]>} [interfaces]
 * @returns {string[]}
 */
export function computeBroadcastTargets (interfaces = os.networkInterfaces()) {
  const targets = new Set(['255.255.255.255'])
  for (const list of Object.values(interfaces || {})) {
    if (!Array.isArray(list)) continue
    for (const info of list) {
      if (!info || info.internal) continue
      const family = typeof info.family === 'string' ? info.family : (info.family === 4 ? 'IPv4' : '')
      if (family !== 'IPv4' || !info.address || !info.netmask) continue
      const ipParts = info.address.split('.').map(Number)
      const maskParts = info.netmask.split('.').map(Number)
      if (ipParts.length !== 4 || maskParts.length !== 4) continue
      const bcast = ipParts.map((p, idx) => ((p | (~maskParts[idx] & 255)) >>> 0) & 255).join('.')
      if (bcast && bcast !== '0.0.0.0') targets.add(bcast)
    }
  }
  return [...targets]
}

/**
 * Broadcast a Wake-on-LAN magic packet over UDP port 9 (and 7) to local subnet broadcasts.
 * @param {string} mac
 * @param {{ broadcastTargets?: string[], port?: number }} [opts]
 */
export async function sendWakeOnLanPacket (mac, { broadcastTargets = null, port = 9 } = {}) {
  const normalized = normalizeMacAddress(mac)
  if (!normalized) return { ok: false, error: 'Invalid MAC address' }
  const packet = buildMagicPacket(normalized)
  const targets = Array.isArray(broadcastTargets) && broadcastTargets.length
    ? broadcastTargets
    : computeBroadcastTargets()

  let sent = 0
  await new Promise((resolve) => {
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true })
    sock.on('error', () => {
      try { sock.close() } catch {}
      resolve()
    })
    sock.bind(0, () => {
      try { sock.setBroadcast(true) } catch {}
      let remaining = targets.length
      if (!remaining) {
        try { sock.close() } catch {}
        return resolve()
      }
      for (const addr of targets) {
        sock.send(packet, port, addr, (err) => {
          if (!err) sent++
          remaining--
          if (remaining <= 0) {
            try { sock.close() } catch {}
            resolve()
          }
        })
      }
    })
  })
  return { ok: sent > 0, mac: normalized, sent, targets }
}

const BIOS_GUIDE_STEPS = [
  'BIOS / UEFI (cannot be checked or enabled from Windows): Restart into BIOS (Del / F2), enable "Wake on LAN" / "Wake on PCI-E / PME" / "Resume by PCI-E Device", and disable "ErP Ready / Deep Sleep". This is often off by default (especially on laptops). Keep laptops on AC power. If the Ethernet port LED turns off during Sleep, BIOS Wake-on-LAN is still off.'
]

// Curated OUI prefixes for automatic router classification (zero external calls, instant offline detection).
const ROUTER_OUI_DB = Object.freeze([
  // Prosumer / Open / WoL-friendly routers
  { prefixes: ['04:D4:C4', '04:92:26', '08:60:6E', '10:7B:44', '14:DD:A9', '1C:87:2C', '2C:FD:A1', '30:5A:3A', '38:D5:47', '40:B0:76', '50:46:5D', '60:45:CB', '70:8B:CD', 'AC:9E:17', 'B0:6E:BF', 'D4:5D:64', 'F0:2F:74'], vendor: 'ASUS', kind: 'prosumer' },
  { prefixes: ['94:83:C4'], vendor: 'GL.iNet (OpenWrt)', kind: 'prosumer' },
  { prefixes: ['00:0C:42', '08:55:31', '18:FD:74', '2C:C8:1B', '48:8F:5A', '4C:5E:0C', '64:D1:54', '6C:3B:6B', '74:4D:28', 'B8:69:F4', 'CC:2D:E0', 'D4:CA:6D', 'DC:2C:6E', 'E4:8D:8C'], vendor: 'MikroTik', kind: 'prosumer' },
  { prefixes: ['00:15:6D', '04:18:D6', '18:E8:29', '24:5A:4C', '44:D9:E7', '68:72:51', '70:A7:41', '74:83:C2', '78:8A:20', '80:2A:A8', 'B4:FB:E4', 'DC:9F:DB', 'E0:63:DA', 'F0:9F:C2', 'FC:EC:DA'], vendor: 'Ubiquiti UniFi', kind: 'prosumer' },
  { prefixes: ['00:04:0E', '00:15:0C', '00:1C:4A', '00:1F:3F', '00:24:FE', '08:96:D7', '24:65:11', '34:31:C4', '38:10:D5', '44:4E:6D', '5C:49:79', '7C:FF:4D', '9C:C7:A6', 'BC:05:43', 'C0:25:06', 'C8:0E:14', 'CC:CE:1E', 'DC:39:6F', 'E0:28:6D'], vendor: 'AVM FRITZ!Box', kind: 'prosumer' },
  { prefixes: ['00:11:32', '90:09:D0'], vendor: 'Synology', kind: 'prosumer' },
  { prefixes: ['14:CC:20', '18:A6:F7', '30:B5:C2', '50:C7:BF', '54:AF:97', '60:E3:27', '78:8C:B5', '98:DA:C4', 'A4:2B:B0', 'B0:BE:76', 'C0:06:C3', 'D8:0D:17', 'E8:94:F6', 'F4:F2:6D'], vendor: 'TP-Link', kind: 'consumer' },
  { prefixes: ['00:09:5B', '00:14:6C', '00:1B:2F', '00:1E:2A', '00:24:B2', '20:4E:7F', '28:C6:8E', '44:94:FC', '6C:B0:CE', '84:1B:5E', 'A0:21:B7', 'C0:3F:0E', 'E0:46:9A'], vendor: 'Netgear', kind: 'consumer' },
  // Common ISP-issued gateways (typically locked without Tailscale/WoL webhooks)
  { prefixes: ['3C:F0:83', '00:1A:2A', '00:23:08', '18:83:BF', '34:8A:AE', '50:7E:5D', '74:31:70', '88:03:55', '9C:80:DF', 'AC:20:2E', 'C0:05:C2', 'E4:C1:46'], vendor: 'Arcadyan (ISP gateway)', kind: 'isp' },
  { prefixes: ['00:19:70', '00:1E:74', '00:26:44', '10:0D:7F', '18:62:2C', '20:E8:82', '34:27:92', '44:CE:7D', '5C:A3:9D', '68:A3:78', '7C:03:D8', '8C:19:B5', 'A0:1B:29', 'C8:CD:72', 'DC:00:B0', 'E0:CE:C3', 'F4:CA:E5'], vendor: 'Sagemcom (ISP gateway)', kind: 'isp' },
  { prefixes: ['00:14:7F', '00:1F:9F', '00:26:4D', '10:13:31', '30:91:8F', '44:32:C8', '58:98:35', '6C:B0:CE', '88:F7:C7', 'A4:B1:E9', 'C4:EA:1D', 'D8:B6:B7', 'E0:B9:E5'], vendor: 'Technicolor (ISP gateway)', kind: 'isp' },
  { prefixes: ['00:18:82', '00:25:9E', '04:BD:70', '10:47:80', '20:F3:A3', '48:46:FB', '54:89:98', '70:72:3C', '88:CE:FA', 'AC:E2:15', 'C8:D1:5E', 'E0:24:7F'], vendor: 'Huawei (ISP gateway)', kind: 'isp' },
  { prefixes: ['00:19:C6', '00:22:93', '14:60:80', '34:4B:50', '54:22:F8', '74:A7:8E', '98:F5:37', 'CC:1A:FA', 'F4:B8:A7'], vendor: 'ZTE (ISP gateway)', kind: 'isp' }
])

/**
 * Identify a router vendor and class (`'prosumer' | 'consumer' | 'isp' | 'unknown'`) from its MAC OUI.
 * @param {string} mac
 */
export function identifyRouterVendor (mac) {
  const norm = normalizeMacAddress(mac)
  if (!norm) return { vendor: 'Unknown router', kind: 'unknown', mac: '' }
  const prefix = norm.slice(0, 8)
  for (const row of ROUTER_OUI_DB) {
    if (row.prefixes.includes(prefix)) {
      return { vendor: row.vendor, kind: row.kind, mac: norm }
    }
  }
  return { vendor: 'Unknown router', kind: 'unknown', mac: norm }
}

/**
 * Detect default gateway IP & MAC on the local LAN (fast, read-only).
 */
export async function detectDefaultGateway () {
  try {
    if (process.platform === 'win32') {
      const ps = `
$gw = (Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object RouteMetric | Select-Object -First 1).NextHop
$mac = if ($gw) { (Get-NetNeighbor -IPAddress $gw -ErrorAction SilentlyContinue | Select-Object -First 1).LinkLayerAddress } else { '' }
[PSCustomObject]@{ ip = [string]$gw; mac = [string]$mac } | ConvertTo-Json -Compress
`
      const { stdout } = await execFileAsync(getWindowsPowerShellPath(), ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 8000, windowsHide: true })
      const parsed = JSON.parse(String(stdout || '{}').trim() || '{}')
      const info = identifyRouterVendor(parsed.mac)
      return { ip: String(parsed.ip || '').trim(), ...info }
    }
    if (process.platform === 'linux') {
      const { stdout } = await execFileAsync('ip', ['route', 'show', 'default'], { timeout: 3000 })
      const m = String(stdout || '').match(/default via ([0-9.]+)/)
      const ip = m ? m[1] : ''
      let mac = ''
      if (ip) {
        const neigh = await execFileAsync('ip', ['neigh', 'show', ip], { timeout: 3000 }).catch(() => ({ stdout: '' }))
        const mm = String(neigh.stdout || '').match(/lladdr\s+([0-9a-f:]{17})/i)
        if (mm) mac = mm[1]
      }
      return { ip, ...identifyRouterVendor(mac) }
    }
  } catch {}
  return { ip: '', vendor: 'Unknown router', kind: 'unknown', mac: '' }
}

/**
 * Automatically determine and rank the best local & away-from-home wake methods for this user's setup.
 * @param {{
 *   osReady?: boolean,
 *   isWifi?: boolean,
 *   fastStartupEnabled?: boolean,
 *   tailscaleActive?: boolean,
 *   router?: { ip?: string, vendor?: string, kind?: string } | null
 * }} ctx
 */
export function recommendRemoteWakeStrategy (ctx = {}) {
  const router = ctx.router || { vendor: 'Unknown router', kind: 'unknown' }
  const tailscaleActive = Boolean(ctx.tailscaleActive)
  const options = []

  if (router.kind === 'prosumer') {
    options.push({
      id: 'router-wol',
      badge: 'Best $0 option',
      title: `Use your ${router.vendor} router`,
      detail: `Your router (${router.vendor}) supports built-in Wake-on-LAN or Tailscale directly on the router, so you can wake your PC from anywhere with zero extra hardware.`
    })
  }

  if (router.kind === 'isp') {
    options.push({
      id: 'smart-plug',
      badge: 'Best 24/7 reliable (~$10)',
      title: 'Smart Plug + BIOS "Power On after AC Loss"',
      detail: `Your router (${router.vendor}) is locked by your internet provider and forgets your PC once it has been asleep for a while. A $10 Shelly/Tapo smart plug + BIOS AC Power Recovery wakes your PC reliably 24/7, even from full shutdown.`
    })
    options.push({
      id: 'tv-relay',
      badge: 'Free ($0) when TV is awake',
      title: 'Shiro TV Wake-on-LAN Relay over Tailscale',
      detail: 'Install Tailscale on a wall-plugged Android TV and enable "Wake-on-LAN relay" in Shiro TV. Works great on dedicated TV boxes (Shield/Mi Box); built-in smart TVs (Xiaomi/TCL/Sony) may pause background apps during long overnight standby.'
    })
  } else {
    options.push({
      id: 'tv-relay',
      badge: router.kind === 'prosumer' ? 'Alternative ($0)' : 'Best $0 option',
      title: 'Shiro TV / Always-on LAN Relay over Tailscale',
      detail: tailscaleActive
        ? 'Tailscale is already active on this PC. Enable "Wake-on-LAN relay" on an always-on Android TV box (or Pi/Home Assistant) and paste its Tailscale URL into Remote Wake URL on your phone.'
        : 'Install Tailscale on this PC and an always-on Android TV box / Pi / Home Assistant, then enter its Remote Wake URL on your phone.'
    })
    options.push({
      id: 'smart-plug',
      badge: 'Most bulletproof (~$10)',
      title: 'Smart Plug + BIOS "Power On after AC Loss"',
      detail: 'Works with any router and wakes your PC even from full power-off or a frozen OS.'
    })
  }

  let headline = ''
  if (router.kind === 'prosumer') {
    headline = `Detected ${router.vendor} router: you can wake this PC at home directly and away via your router with $0 extra hardware.`
  } else if (router.kind === 'isp') {
    headline = `Detected ${router.vendor}: waking at home works over Wi-Fi; waking away from home needs either an always-on Tailscale relay (e.g. TV box/Pi) or a $10 smart plug.`
  } else {
    headline = `Home Wi-Fi wake works directly once OS + BIOS WoL are enabled. For waking away from home, use a Tailscale LAN relay or a smart plug.`
  }

  return {
    homeReady: Boolean(ctx.osReady && !ctx.isWifi),
    recommendedAwayMethod: options[0]?.id || 'tv-relay',
    headline,
    options
  }
}

function buildWindowsGuide ({ interfaceName = 'Ethernet', isWifi = false, osReady = false, fastStartupEnabled = false } = {}) {
  const steps = []
  if (isWifi) {
    steps.push(`Your active connection ("${interfaceName}") is Wi-Fi. Most PCs only support Wake-on-LAN over wired Ethernet; plug in an Ethernet cable if waking doesn't respond.`)
  }
  if (!osReady) {
    steps.push(`Windows Device Manager: Open Device Manager → Network adapters → right-click "${interfaceName}" → Properties → Power Management → check "Allow this device to wake the computer" and "Only allow a magic packet to wake the computer".`)
    steps.push(`Windows Advanced tab: In the same adapter Properties → Advanced tab → set "Wake on Magic Packet" to Enabled.`)
  }
  if (fastStartupEnabled) {
    steps.push('Windows Fast Startup is currently ON (which can block Wake-on-LAN from full Shutdown). Control Panel → Power Options → Choose what the power buttons do → uncheck "Turn on fast startup" (or use Sleep instead of Shutdown).')
  }
  steps.push(...BIOS_GUIDE_STEPS)
  return steps
}

/** Whether `ethtool` says that waking by a magic packet is on. Its "Supports Wake-on:" line only says what the adapter could do. */
export const isMagicWakeOn = (ethtoolText) => /^\s*Wake-on:\s*[a-z]*g/im.test(String(ethtoolText || ''))

/**
 * Inspect the local PC's OS-level Wake-on-LAN readiness.
 * Never throws; returns a clear human summary and tailored setup steps.
 */
export async function checkWolReadiness () {
  const { mac, interfaceName, lanIp } = detectLanMacAddress()
  const net = detectNetworkAddresses()
  const router = await detectDefaultGateway()
  const platform = process.platform
  const isWifi = /wi-?fi|wlan|wireless/i.test(interfaceName)
  const tailscaleActive = Boolean(net.tailscaleIp)

  if (!mac) {
    return {
      ok: true,
      platform,
      mac: '',
      interfaceName: '',
      lanIp,
      isWifi: false,
      osReady: false,
      fastStartupEnabled: false,
      canAutoConfigure: false,
      router,
      recommendation: recommendRemoteWakeStrategy({ osReady: false, isWifi: false, tailscaleActive, router }),
      summary: 'No active local network adapter was detected.',
      steps: ['Connect this PC to your home network (Ethernet recommended for Wake-on-LAN).', ...BIOS_GUIDE_STEPS]
    }
  }

  if (platform === 'win32') {
    try {
      // Escape all 5 PowerShell single-quote variants and strip control characters.
      const safeName = String(interfaceName || '').replace(/[\r\n\0]/g, '').replace(/['\u2018\u2019\u201A\u201B]/g, '$&$&')
      const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$adapter = Get-NetAdapter -Name '${safeName}' | Select-Object -First 1
if (-not $adapter) { $adapter = Get-NetAdapter | Where-Object { $_.Status -eq 'Up' -and $_.MacAddress } | Select-Object -First 1 }
$pm = if ($adapter) { Get-NetAdapterPowerManagement -Name $adapter.Name } else { $null }
$adv = if ($adapter) { Get-NetAdapterAdvancedProperty -Name $adapter.Name -RegistryKeyword '*WakeOnMagicPacket' | Select-Object -First 1 } else { $null }
$armed = (powercfg /devicequery wake_armed) -join "\`n"
$hiber = (Get-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power' -Name 'HiberbootEnabled').HiberbootEnabled
[PSCustomObject]@{
  name = $adapter.Name
  desc = $adapter.InterfaceDescription
  media = [string]$adapter.MediaType
  wakeOnMagic = [string]$pm.WakeOnMagicPacket
  advWake = [string]$adv.RegistryValue
  armedList = $armed
  fastStartup = ($hiber -eq 1)
} | ConvertTo-Json -Compress
`
      const { stdout } = await execFileAsync(getWindowsPowerShellPath(), ['-NoProfile', '-NonInteractive', '-Command', psScript], { timeout: 12000, windowsHide: true })
      const parsed = JSON.parse(String(stdout || '{}').trim() || '{}')
      const desc = String(parsed.desc || '').trim()
      const name = String(parsed.name || interfaceName).trim()
      const wifi = isWifi || /802\.11|wireless|wi-?fi/i.test(`${name} ${desc} ${parsed.media || ''}`)
      const magicEnabled = /enabled/i.test(String(parsed.wakeOnMagic || '')) || String(parsed.advWake || '') === '1'
      const wakeArmed = desc ? String(parsed.armedList || '').toLowerCase().includes(desc.toLowerCase()) : false
      const fastStartupEnabled = parsed.fastStartup === true
      const osReady = magicEnabled && wakeArmed

      let summary = ''
      if (osReady && !wifi && !fastStartupEnabled) {
        summary = `Windows is ready for Wake-on-LAN on ${name} (${mac}). BIOS Wake-on-LAN cannot be checked automatically, so make sure it is enabled in BIOS (often off by default on laptops).`
      } else if (osReady && fastStartupEnabled) {
        summary = `Adapter ${name} is Wake-on-LAN ready, but Windows Fast Startup is on (Sleep wakes fine; disable Fast Startup to wake from full Shutdown).`
      } else if (osReady && wifi) {
        summary = `Wi-Fi adapter ${name} has Wake-on-Magic-Packet enabled, though wired Ethernet is much more reliable for waking.`
      } else {
        summary = `Windows Wake-on-LAN is not enabled on ${name} yet. Click "Auto-configure" or follow the steps below.`
      }

      return {
        ok: true,
        platform,
        mac,
        interfaceName: name,
        adapterDescription: desc,
        lanIp,
        isWifi: wifi,
        osReady,
        wakeOnMagicPacket: magicEnabled,
        wakeArmed,
        fastStartupEnabled,
        canAutoConfigure: true,
        router,
        recommendation: recommendRemoteWakeStrategy({ osReady, isWifi: wifi, fastStartupEnabled, tailscaleActive, router }),
        summary,
        steps: buildWindowsGuide({ interfaceName: name, isWifi: wifi, osReady, fastStartupEnabled })
      }
    } catch {
      return {
        ok: true,
        platform,
        mac,
        interfaceName,
        lanIp,
        isWifi,
        osReady: false,
        fastStartupEnabled: false,
        canAutoConfigure: true,
        router,
        recommendation: recommendRemoteWakeStrategy({ osReady: false, isWifi, fastStartupEnabled: false, tailscaleActive, router }),
        summary: `Could not inspect Windows adapter settings automatically for ${interfaceName} (${mac}).`,
        steps: buildWindowsGuide({ interfaceName, isWifi, osReady: false, fastStartupEnabled: false })
      }
    }
  }

  if (platform === 'linux') {
    let osReady = false
    try {
      const { stdout } = await execFileAsync('ethtool', [interfaceName], { timeout: 4000 })
      osReady = isMagicWakeOn(stdout)
    } catch {}
    return {
      ok: true,
      platform,
      mac,
      interfaceName,
      lanIp,
      isWifi,
      osReady,
      fastStartupEnabled: false,
      canAutoConfigure: true,
      router,
      recommendation: recommendRemoteWakeStrategy({ osReady, isWifi, fastStartupEnabled: false, tailscaleActive, router }),
      summary: osReady
        ? `Linux Wake-on-LAN (MagicPacket) is enabled on ${interfaceName} (${mac}).`
        : `Wake-on-LAN is not currently enabled on ${interfaceName}.`,
      steps: [
        `Run once (or add to systemd/NetworkManager): sudo ethtool -s ${interfaceName} wol g`,
        ...BIOS_GUIDE_STEPS
      ]
    }
  }

  if (platform === 'darwin') {
    let osReady = false
    try {
      const { stdout } = await execFileAsync('pmset', ['-g'], { timeout: 4000 })
      osReady = /\bwomp\s+1\b/.test(String(stdout || ''))
    } catch {}
    return {
      ok: true,
      platform,
      mac,
      interfaceName,
      lanIp,
      isWifi,
      osReady,
      fastStartupEnabled: false,
      canAutoConfigure: false,
      router,
      recommendation: recommendRemoteWakeStrategy({ osReady, isWifi, fastStartupEnabled: false, tailscaleActive, router }),
      summary: osReady
        ? `macOS "Wake for network access" is enabled (${mac}).`
        : 'macOS "Wake for network access" appears to be off.',
      steps: [
        'System Settings → Energy / Battery → Options → enable "Wake for network access" (or run: sudo pmset -a womp 1).'
      ]
    }
  }

  return {
    ok: true,
    platform,
    mac,
    interfaceName,
    lanIp,
    isWifi,
    osReady: false,
    fastStartupEnabled: false,
    canAutoConfigure: false,
    router,
    recommendation: recommendRemoteWakeStrategy({ osReady: false, isWifi, fastStartupEnabled: false, tailscaleActive, router }),
    summary: `Detected MAC ${mac} on ${interfaceName}.`,
    steps: BIOS_GUIDE_STEPS
  }
}

/**
 * Attempt to automatically enable OS-level Wake-on-LAN on this PC.
 * On Windows, requests a single UAC prompt to enable WakeOnMagicPacket + device wake + disable Fast Startup.
 */
export async function autoConfigureWol () {
  const before = await checkWolReadiness()
  if (!before.mac || !before.interfaceName) {
    return { ok: false, error: 'No active local network adapter detected.', status: before }
  }

  if (process.platform === 'win32') {
    const safeName = String(before.interfaceName || '').replace(/[\r\n\0]/g, '').replace(/['\u2018\u2019\u201A\u201B]/g, '$&$&')
    const elevatedCmd = [
      `$adapter = Get-NetAdapter -Name '${safeName}' -ErrorAction SilentlyContinue | Select-Object -First 1`,
      `if ($adapter) {`,
      `  Set-NetAdapterPowerManagement -Name $adapter.Name -WakeOnMagicPacket Enabled -ErrorAction SilentlyContinue`,
      `  Set-NetAdapterAdvancedProperty -Name $adapter.Name -RegistryKeyword '*WakeOnMagicPacket' -RegistryValue 1 -ErrorAction SilentlyContinue`,
      `  Set-NetAdapterAdvancedProperty -Name $adapter.Name -RegistryKeyword 'ShutdownWake' -RegistryValue 1 -ErrorAction SilentlyContinue`,
      `  if ($adapter.InterfaceGuid) {`,
      `    $regKey = Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e972-e325-11ce-bfc1-08002be10318}\\*' -ErrorAction SilentlyContinue | Where-Object { $_.NetCfgInstanceId -eq $adapter.InterfaceGuid } | Select-Object -First 1`,
      `    if ($regKey) {`,
      `      $cur = 0; if ($null -ne $regKey.PnPCapabilities) { $cur = [int]$regKey.PnPCapabilities }`,
      `      Set-ItemProperty -Path $regKey.PSPath -Name 'PnPCapabilities' -Type DWord -Value (($cur -band (-bnot 0x18)) -bor 0x100) -ErrorAction SilentlyContinue`,
      `    }`,
      `  }`,
      `  if ($adapter.PnPDeviceID) {`,
      `    $pnp = $adapter.PnPDeviceID`,
      `    Get-CimInstance -Namespace root\\wmi -ClassName MSPower_DeviceWakeEnable -ErrorAction SilentlyContinue | Where-Object { $_.InstanceName -like "$pnp*" } | Set-CimInstance -Property @{ Enable = $true } -ErrorAction SilentlyContinue`,
      `    Get-CimInstance -Namespace root\\wmi -ClassName MSNdis_DeviceWakeOnMagicPacketOnly -ErrorAction SilentlyContinue | Where-Object { $_.InstanceName -like "$pnp*" } | Set-CimInstance -Property @{ EnableWakeOnMagicPacketOnly = $true } -ErrorAction SilentlyContinue`,
      `  }`,
      `  if ($adapter.InterfaceDescription) { & powercfg /deviceenablewake $adapter.InterfaceDescription }`,
      `}`,
      `Set-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power' -Name 'HiberbootEnabled' -Value 0 -ErrorAction SilentlyContinue`
    ].join('\n')

    try {
      const encoded = Buffer.from(elevatedCmd, 'utf16le').toString('base64')
      const psExe = getWindowsPowerShellPath()
      const safePsExe = psExe.replace(/'/g, "''")
      const launcher = `Start-Process -FilePath '${safePsExe}' -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${encoded}'`
      await execFileAsync(psExe, ['-NoProfile', '-NonInteractive', '-Command', launcher], { timeout: 30_000, windowsHide: true })
      const after = await checkWolReadiness()
      return {
        ok: !!after.osReady,
        needsManualSetup: !after.osReady,
        message: after.osReady
          ? `Wake-on-LAN enabled in Windows on ${after.interfaceName}. BIOS Wake-on-LAN cannot be changed automatically, so make sure "Wake on LAN" / "Wake on PCI-E" is enabled in BIOS.`
          : 'Adapter did not report Wake-on-LAN as enabled after elevation. Follow the setup guide below.',
        status: after
      }
    } catch (err) {
      const after = await checkWolReadiness()
      return {
        ok: false,
        needsManualSetup: true,
        error: 'Administrator permission was cancelled or unavailable. Follow the setup guide below to enable Wake-on-LAN manually.',
        detail: String(err?.message || err),
        status: after
      }
    }
  }

  if (process.platform === 'linux') {
    try {
      await execFileAsync('ethtool', ['-s', before.interfaceName, 'wol', 'g'], { timeout: 5000 })
      const after = await checkWolReadiness()
      return { ok: !!after.osReady, needsManualSetup: !after.osReady, status: after }
    } catch {
      return {
        ok: false,
        needsManualSetup: true,
        error: `Root permission is required. Run: sudo ethtool -s ${before.interfaceName} wol g`,
        status: before
      }
    }
  }

  return {
    ok: false,
    needsManualSetup: true,
    error: 'Automatic Wake-on-LAN configuration is not supported on this OS. Follow the setup guide below.',
    status: before
  }
}
