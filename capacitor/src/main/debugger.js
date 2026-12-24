import { SecureLogger, enableWebviewListener } from 'cordova-plugin-secure-logger'
import { Device } from '@capacitor/device'
import { ipcWire } from './ipc.js'
import { hideTokens, hideTokensInFile, rememberPrivate } from '@/modules/logSecrets.js'

const _console = { ...console }
const escape = String.fromCharCode(27)
const stripAnsi = str => str?.replace(new RegExp(`${escape}\\[[0-9;]*m`, 'g'), '')
const safeStringify = (arg) => {
  if (typeof arg === 'string') return arg
  if (arg instanceof Error) return arg.stack || `${arg.name}: ${arg.message}`
  try { return JSON.stringify(arg) } catch { return String(arg) }
}
const wrap = level => (...args) => {
  const cleanLine = hideTokens(stripAnsi(args.map(safeStringify).join(' ')))
  _console[level === 'info' ? 'log' : level](cleanLine)
  try {
    SecureLogger[level](level, cleanLine) // no token, key or password value in the log (common/modules/logSecrets.js)
  } catch {}
}
console.log = wrap('info')
console.debug = wrap('debug')
console.warn = wrap('warn')
console.error = wrap('error')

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