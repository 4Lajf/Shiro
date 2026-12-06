import { readFile } from 'node:fs/promises'
import os from 'node:os'
import { app, ipcMain } from 'electron'
import log from 'electron-log'
import { autoUpdater } from 'electron-updater'
import { hideTokens, hideTokensInMessage } from '@/modules/logSecrets.js'

log.initialize({ spyRendererConsole: true })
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
    return hideTokens(await readFile(log.transports.file.getFile().path, 'utf8')) // "Save Log": also cleans lines an older version wrote
  }
}