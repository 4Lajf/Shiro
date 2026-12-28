import { SecureLogger, enableWebviewListener } from 'cordova-plugin-secure-logger'
import { Device } from '@capacitor/device'
import { ipcWire } from './ipc.js'
import { hideTokens, hideTokensInFile, rememberPrivate } from '@/modules/logSecrets.js'
import { installConsoleRedaction } from './consoleRedaction.js'

installConsoleRedaction(console, SecureLogger, hideTokens)

enableWebviewListener()
SecureLogger.setEventCacheFlushInterval(1_000)
SecureLogger.configure({
  minLevel: 2,
  maxFileSizeBytes: 4_000_000, // 4MB
  maxTotalCacheSizeBytes: 10_000_000, // 10MB
  maxFileCount: 10
}).catch(error => console.error('SecureLogger configure failed', JSON.stringify(error)))

export default class Debug {
  constructor () {
    ipcWire.handle('common:resetLog', async () => ({ success: await SecureLogger.clearCache() }))
    ipcWire.on('common:hideInLog', (_event, texts) => rememberPrivate(texts))
    ipcWire.handle('common:getDeviceInfo', async () => {
      const [info, battery] = await Promise.all([Device.getInfo(), Device.getBatteryInfo(), Device.getId()])
      return {
        info,
        battery,
        ram: navigator.deviceMemory ?? {}
      }
    })
  }

  async getLogContents() {
    const blob = await SecureLogger.getCacheBlob()
    return hideTokensInFile(new TextDecoder().decode(blob)) // "Save Log": also cleans lines an older version wrote
  }
}