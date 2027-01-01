import { toast } from 'svelte-sonner'
import { ANDROID } from '@/modules/bridge.js'
import { handlePairingLink } from '@/modules/remoteServer/client.js'
import { autoConfigureWol } from '@/modules/remoteServer/hostBridge.js'

/**
 * Launch the Android QR code scanner and apply a `shiro://pair` pairing link if scanned.
 * @param {{ onPaired?: () => void }} [opts]
 * @returns {Promise<boolean>} true if a pairing link was processed
 */
export async function scanShiroPairingQr ({ onPaired } = {}) {
  if (typeof ANDROID.scanQrCode !== 'function') return false
  try {
    const res = await ANDROID.scanQrCode()
    if (res?.cancelled) {
      if (res.error) {
        toast.error('Could not scan the QR code', {
          description: /permission/i.test(res.error)
            ? 'Allow Shiro to use the camera in your phone settings, or type the 6-digit code instead.'
            : 'Try again, or type the 6-digit code instead.'
        })
      }
      return false
    }
    const text = String(res?.content || '').trim()
    if (!text) return false
    if (/^shiro:\/\/pair/i.test(text)) {
      const pairRes = await handlePairingLink(text, { fromApp: true })
      if (!pairRes?.ok) return false
      onPaired?.()
      return true
    }
    toast.error('Not a Shiro pairing QR code', { description: text.slice(0, 80) })
    return false
  } catch (err) {
    toast.error('QR scan failed', { description: String(err?.message || err) })
    return false
  }
}

/**
 * Run OS Wake-on-LAN auto-configuration and show consistent user feedback.
 * @param {{ refreshWol?: () => Promise<void>, onStatus?: (status: any) => void, onGuideNeeded?: () => void }} [opts]
 * @returns {Promise<boolean>} true if OS WoL configuration succeeded
 */
export async function runAutoConfigureWol ({ refreshWol, onStatus, onGuideNeeded } = {}) {
  const res = await autoConfigureWol()
  if (res?.status) onStatus?.(res.status)
  else await refreshWol?.()
  if (res?.ok) {
    toast.success('Wake-on-LAN configured', { description: res.message || 'Windows settings are ready. BIOS Wake-on-LAN cannot be enabled automatically, so make sure it is on in BIOS.' })
    return true
  }
  onGuideNeeded?.()
  toast.warning('Manual Wake-on-LAN step needed', { description: res?.error || 'Follow the setup guide below.' })
  return false
}
