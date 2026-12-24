import { readFile } from 'node:fs/promises'
import os from 'node:os'
import { app, ipcMain } from 'electron'
import log from 'electron-log'
import { autoUpdater } from 'electron-updater'
import { hideTokens, hideTokensInMessage, rememberPrivate } from '@/modules/logSecrets.js'

// Use Electron 45+'s single-object `console-message` listener instead of electron-log's
// deprecated multi-arg `spyRendererConsole`, and ignore internal DevTools frontend noise.
log.initialize({ spyRendererConsole: false })
const CONSOLE_LEVELS = { verbose: 'debug', debug: 'debug', info: 'info', warning: 'warn', warn: 'warn', error: 'error' }
app.on('web-contents-created', (_event, contents) => {
  contents.on('console-message', (details) => {
    if (contents.isDestroyed() || contents.getType() === 'devtools') return
    if (typeof details?.sourceId === 'string' && details.sourceId.startsWith('devtools://')) return
    const message = details?.message ?? ''
    if (!message) return
    const level = CONSOLE_LEVELS[details?.level] || 'info'
    log.processMessage({
      data: [message],
      level,
      variables: { processType: 'renderer' }
    })
  })
})
log.transports.file.level = 'debug'
log.transports.file.maxSize = 10_000_000 // 10MB
// No sign-in token, key or password value is written to the log, whatever line prints it (common/modules/logSecrets.js; security audit 2026-11-11).
log.hooks.push(hideTokensInMessage)
autoUpdater.logger = log

log.errorHandler.startCatching({
  onError ({ error, processType, versions }) {
    log.error(`[${processType}] Uncaught exception:`, error.stack, versions)
  }
})

export default class Debug {
  constructor () {
    ipcMain.handle('common:resetLog', async () => ({ success: await log.transports.file.getFile().clear() }))
    ipcMain.on('common:hideInLog', (_event, texts) => rememberPrivate(texts))
    ipcMain.handle('common:getDeviceInfo', async () => {
      const { model = 'Unknown', speed = 0 } = os.cpus()[0] || {}
      return {
        features: app.getGPUFeatureStatus(),
        info: await app.getGPUInfo('complete'),
        cpu: { model, speed },
        ram: os.totalmem()
      }
    })
  }

  async getLogContents() {
    // "Save Log": also cleans lines an older version wrote. Part by part, each from the start of an entry, so the windows go on working.
    const text = await readFile(log.transports.file.getFile().path, 'utf8')
    let clean = ''
    for (let from = 0; from < text.length;) {
      const next = text.indexOf('\n[20', from + 200_000)
      const to = next === -1 ? text.length : next + 1
      clean += hideTokens(text.slice(from, to))
      from = to
      await new Promise((resolve) => setImmediate(resolve))
    }
    return clean
  }
}