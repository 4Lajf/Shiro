import { SUPPORTS } from '@/modules/support.js'
import { COMMON } from '@/modules/bridge.js'
import { BasePlayerEngine } from './baseEngine.js'
import { ElectronMpvAdapter } from './adapters/electronMpvAdapter.js'
import { AndroidMpvAdapter } from './adapters/androidMpvAdapter.js'
import { Html5PlayerAdapter } from './adapters/html5PlayerAdapter.js'

export { BasePlayerEngine }

/**
 * Create the platform-appropriate player engine (`libmpv` on Electron/Android, or HTML5 + JASSUB on webOS/browser).
 * @param {Record<string, any>} [opts]
 * @returns {BasePlayerEngine}
 */
export function createPlayerEngine (opts = {}) {
  if (SUPPORTS.html5Player) return new Html5PlayerAdapter(opts)
  const emulated = process.env.NODE_ENV === 'development' && !!COMMON.getPlatformInfo?.()?.emulate
  if (SUPPORTS.isAndroid && !emulated) return new AndroidMpvAdapter(opts)
  return new ElectronMpvAdapter(opts)
}
