import { SUPPORTS } from '@/modules/support.js'
import { COMMON } from '@/modules/bridge.js'
import { BasePlayerEngine } from './baseEngine.js'
import { ElectronMpvAdapter } from './adapters/electronMpvAdapter.js'
import { AndroidMpvAdapter } from './adapters/androidMpvAdapter.js'

export { BasePlayerEngine }

/**
 * Create the platform-appropriate `libmpv` player engine (Electron desktop or Android/TV Capacitor).
 * @param {Record<string, any>} [opts]
 * @returns {BasePlayerEngine}
 */
export function createPlayerEngine (opts = {}) {
  const emulated = process.env.NODE_ENV === 'development' && !!COMMON.getPlatformInfo?.()?.emulate
  if (SUPPORTS.isAndroid && !emulated) return new AndroidMpvAdapter(opts)
  return new ElectronMpvAdapter(opts)
}
