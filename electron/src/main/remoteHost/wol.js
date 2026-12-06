import os from 'node:os'
import dgram from 'node:dgram'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { detectNetworkAddresses, isPrivateLanIPv4 } from '../localIndex/network.js'

const execFileAsync = promisify(execFile)

/**
 * Normalize a MAC address to uppercase colon-separated `AA:BB:CC:DD:EE:FF`.
 * Rejects invalid formats and all-zero / broadcast MACs.
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeMacAddress (raw) {
  const hex = String(raw || '').trim().replace(/[^a-fA-F0-9]/g, '').toUpperCase()
  if (hex.length !== 12) return ''
  if (hex === '000000000000' || hex === 'FFFFFFFFFFFF') return ''
  return hex.match(/.{2}/g).join(':')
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
  'BIOS / UEFI: Restart your PC into BIOS (Del / F2), enable "Wake on PCI-E / PME" or "Resume by PCI-E Device", and disable "ErP Ready / Deep Sleep" so the network port stays powered while asleep/off.'
]

function buildWindowsGuide ({ interfaceName = 'Ethernet', isWifi = false, osReady = false, fastStartupEnabled = false } = {}) {
  const steps = []
  if (isWifi) {
    steps.push(`Your active connection ("${interfaceName}") is Wi-Fi. Most PCs only support Wake-on-LAN over wired Ethernet — plug in an Ethernet cable if waking doesn't respond.`)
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

/**
 * Inspect the local PC's OS-level Wake-on-LAN readiness.
 * Never throws; returns a clear human summary and tailored setup steps.
 */
export async function checkWolReadiness () {
  const { mac, interfaceName, lanIp } = detectLanMacAddress()
  const platform = process.platform
  const isWifi = /wi-?fi|wlan|wireless/i.test(interfaceName)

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
      summary: 'No active local network adapter was detected.',
      steps: ['Connect this PC to your home network (Ethernet recommended for Wake-on-LAN).', ...BIOS_GUIDE_STEPS]
    }
  }

  if (platform === 'win32') {
    try {
      const safeName = interfaceName.replace(/'/g, "''")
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
      const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], { timeout: 6000 })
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
        summary = `Windows is ready for Wake-on-LAN on ${name} (${mac}). Remember to keep BIOS "Wake on PCI-E" enabled.`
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
        summary: `Could not inspect Windows adapter settings automatically for ${interfaceName} (${mac}).`,
        steps: buildWindowsGuide({ interfaceName, isWifi, osReady: false, fastStartupEnabled: false })
      }
    }
  }

  if (platform === 'linux') {
    let osReady = false
    try {
      const { stdout } = await execFileAsync('ethtool', [interfaceName], { timeout: 4000 })
      osReady = /Wake-on:\s*[a-z]*g/i.test(String(stdout || ''))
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
    const safeName = before.interfaceName.replace(/'/g, "''")
    const safeDesc = String(before.adapterDescription || '').replace(/'/g, "''")
    const elevatedCmd = [
      `Set-NetAdapterPowerManagement -Name '${safeName}' -WakeOnMagicPacket Enabled -ErrorAction SilentlyContinue`,
      `Set-NetAdapterAdvancedProperty -Name '${safeName}' -RegistryKeyword '*WakeOnMagicPacket' -RegistryValue 1 -ErrorAction SilentlyContinue`,
      safeDesc ? `powercfg /deviceenablewake '${safeDesc}'` : '',
      `Set-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power' -Name 'HiberbootEnabled' -Value 0 -ErrorAction SilentlyContinue`
    ].filter(Boolean).join('; ')

    try {
      const encoded = Buffer.from(elevatedCmd, 'utf16le').toString('base64')
      const launcher = `Start-Process powershell.exe -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${encoded}'`
      await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', launcher], { timeout: 30_000 })
      const after = await checkWolReadiness()
      return {
        ok: !!after.osReady,
        needsManualSetup: !after.osReady,
        message: after.osReady
          ? `Wake-on-LAN enabled on ${after.interfaceName}! Make sure BIOS "Wake on PCI-E" is also enabled.`
          : 'Adapter did not report Wake-on-LAN as enabled after elevation — follow the setup guide below.',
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
