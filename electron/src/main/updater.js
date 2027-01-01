import { autoUpdater } from 'electron-updater'
import { app, ipcMain, shell } from 'electron'
import { development } from './util.js'
import semver from 'semver'
import { makeUpdateGate, UPDATE_LATER, UPDATE_NEWER, UPDATE_REFUSED } from './updateCheck.js'

/**
 * Manages application updates for Electron using electron-updater.
 * Supports both stable and nightly release channels.
 */
export default class Updater {
  destroyed = false
  hasUpdate = false
  downloading = false
  isManualInstall = process.platform === 'darwin' || !!process.env.FLATPAK_ID || !!process.env.PORTABLE_EXECUTABLE_FILE

  window
  torrentWindow
  currentVersion
  latestVersion
  availableInterval
  downloadedInterval
  updateChannel = 'stable'

  /**
   * Creates an updater instance and sets up listeners.
   * @param {import('electron').BrowserWindow} window Main application window
   * @param {() => import('electron').BrowserWindow} torrentWindow Function returning torrent window
   * @param {ReturnType<typeof makeUpdateGate>} [gate] Shiro's own check of a downloaded update (updateCheck.js)
   */
  constructor (window, torrentWindow, gate = makeUpdateGate()) {
    this.gate = gate
    this.currentVersion = app.getVersion()
    this.window = window
    this.torrentWindow = torrentWindow
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = false
    if (this.isManualInstall && !development) autoUpdater.isUpdaterActive = () => true
    const isFromApp = (event) => !!this.window && !this.window.isDestroyed() && event?.sender === this.window.webContents && !!event?.senderFrame && event.senderFrame.parent === null
    ipcMain.on('common:checkForUpdates', (event, channel) => {
      if (!isFromApp(event) || this.destroyed || this.window?.isDestroyed?.()) return
      if (channel) this.updateChannel = channel
      autoUpdater.channel = this.updateChannel === 'nightly' ? 'beta' : 'latest'
      autoUpdater.allowPrerelease = this.updateChannel === 'nightly'
      autoUpdater.checkForUpdates()?.catch?.(() => {})
    })
    ipcMain.on('common:setUpdateChannel', (event, channel) => {
      if (!isFromApp(event)) return
      this.setUpdateChannel(channel)
    })
    autoUpdater.on('error', () => {
      if (this.destroyed || this.window?.isDestroyed?.()) return
      // A download that failed is no longer "downloading": the next check starts it again. It stayed set until the app was
      // restarted, so the update never arrived in that session (owner 2026-11-11: nothing final in silence).
      if (!this.hasUpdate) {
        this.downloading = false
        clearInterval(this.availableInterval)
      }
      this.window.webContents.send('common:onUpdateAborted')
    })
    autoUpdater.on('update-available', (info) => {
      if (this.destroyed || this.window?.isDestroyed?.() || this.skipUpdate(info.version) || this.refusedVersion === info.version) return
      else if (this.latestVersion !== info.version) {
        this.hasUpdate = false
        this.downloading = false
        clearInterval(this.availableInterval)
        clearInterval(this.downloadedInterval)
      }
      if (!this.downloading) {
        this.downloading = true
        if (!this.isManualInstall) autoUpdater.downloadUpdate()?.catch?.(() => {})
        else this.hasUpdate = true
        this.availableInterval = setInterval(() => {
          if (this.destroyed || this.window?.isDestroyed?.()) return
          if (!this.hasUpdate || this.isManualInstall) this.window.webContents.send('common:onUpdateAvailable', info.version)
        }, 1_000)
        this.availableInterval.unref?.()
      }
      this.latestVersion = info.version
    })
    autoUpdater.on('update-downloaded', async (info) => {
      if (this.destroyed || this.window?.isDestroyed?.() || this.skipUpdate(info.version) || this.isManualInstall) return
      if (!(await this.passed(this.gate.downloaded(info)))) return
      if (this.destroyed || this.window?.isDestroyed?.()) return
      if (!this.hasUpdate) {
        this.hasUpdate = true
        clearInterval(this.availableInterval)
        this.downloadedInterval = setInterval(() => {
          if (this.destroyed || this.window?.isDestroyed?.()) return
          if (this.hasUpdate) this.window.webContents.send('common:onUpdateDownloaded', info.version)
        }, 1_000)
        this.downloadedInterval.unref?.()
      }
    })
  }

  /**
   * Changes the update channel and triggers a new update check.
   * @param {string} [channel='stable'] Update channel ('stable' or 'nightly')
   */
  setUpdateChannel(channel = 'stable') {
    if (this.destroyed || this.window?.isDestroyed?.()) return
    this.updateChannel = channel
    this.hasUpdate = false
    this.downloading = false
    this.latestVersion = null
    this.refusedVersion = null
    clearInterval(this.availableInterval)
    clearInterval(this.downloadedInterval)
    autoUpdater.channel = this.updateChannel === 'nightly' ? 'beta' : 'latest'
    autoUpdater.allowPrerelease = this.updateChannel === 'nightly'
    autoUpdater.checkForUpdates()?.catch?.(() => {})
  }

  /**
   * Determines if an update should be skipped based on version and channel.
   * @param {string} version Version string to check
   * @returns {boolean} True if update should be skipped
   */
  skipUpdate(version) {
    const validVersion = semver.valid(version)
    const validCurrent = semver.valid(this.currentVersion)
    if (!validVersion || !validCurrent) return false
    if (semver.lt(validVersion, validCurrent)) return true
    return this.updateChannel !== 'nightly' && semver.prerelease(version)
  }

  /**
   * Whether Shiro's own check let the update through (updateCheck.js; always yes while the app holds no key). On a no the
   * check has already deleted the file: nothing is ready any more, and the viewer is told once. When the check could not be made
   * now (`later`) nothing is ready either, and the next look for updates tries this version again.
   * @param {Promise<{ ok: boolean, later?: boolean }>} answer
   * @returns {Promise<boolean>}
   */
  async passed (answer) {
    const { ok: yes, later = false } = await answer.catch(() => ({ ok: false }))
    const ok = yes === true
    if (!ok) {
      this.hasUpdate = false
      this.downloading = false
      if (this.latestVersion && !later) this.refusedVersion = this.latestVersion
      clearInterval(this.availableInterval)
      clearInterval(this.downloadedInterval)
      if (!this.destroyed && !this.window?.isDestroyed?.()) this.window.webContents.send('common:onUpdateRefused', later ? UPDATE_LATER : UPDATE_REFUSED)
    }
    return ok
  }

  /**
   * Asked right before the app closes to install: the installer must still be the file that was checked.
   * @returns {Promise<boolean>}
   */
  readyToInstall () {
    return this.isManualInstall ? Promise.resolve(true) : this.passed(this.gate.beforeInstall())
  }

  /**
   * The viewer pressed "Update now" and nothing is ready any more: a newer version was found while the window was open. The window
   * is told, or it would wait for an install that never comes.
   */
  nothingToInstall () {
    if (this.destroyed || this.window?.isDestroyed?.()) return
    this.window.webContents.send('common:onUpdateRefused', this.downloading ? UPDATE_NEWER : UPDATE_LATER)
  }

  /**
   * Installs the downloaded update and restarts the application.
   * @param {boolean} forceRunAfter Whether to force installation
   * @returns {boolean} True if installation started, false otherwise
   */
  install(forceRunAfter = false) {
    if (this.hasUpdate && forceRunAfter) {
      setImmediate(() => {
        try {
          this.window.close()
          this.torrentWindow().close()
        } catch (e) {}
        clearInterval(this.downloadedInterval)
        if (!this.isManualInstall) autoUpdater.quitAndInstall(true, true)
      })
      if (this.isManualInstall) {
        const url = semver.valid(this.latestVersion) && semver.prerelease(this.latestVersion)
          ? `https://github.com/4Lajf/Shiro/releases/tag/v${this.latestVersion}`
          : 'https://github.com/4Lajf/Shiro/releases/latest'
        shell.openExternal(url)
      }
      this.hasUpdate = false
      return !this.isManualInstall
    }
    return false
  }

  /** Stops update notifications and ignores subsequent update events. */
  destroy() {
    this.destroyed = true
    clearInterval(this.availableInterval)
    clearInterval(this.downloadedInterval)
  }
}