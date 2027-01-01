import { join, resolve as resolvePath, basename } from 'node:path'
import process from 'node:process'

import { toXmlString } from 'powertoast'
import { youtubeServer } from './youtube.js'
import Jimp from 'jimp'
import fs from 'fs'
import * as libraryFs from './libraryFs.js'

import { BrowserWindow, MessageChannelMain, Notification, Tray, Menu, nativeImage, app, dialog, ipcMain, net as electronNet, powerMonitor, shell, session } from 'electron'
import electronShutdownHandler from '@paymoapp/electron-shutdown-handler'

import { development, store, windowBounds, getWindowState, saveWindowState, getDefaultBounds, openOutside, openNotificationLink, sanitizePresetTheme, resolveThemeBackgroundHex } from './util.js'
import { emulateMode, instanceLabel, noAutoDevTools } from './userDataInit.js'
import { guardAppWindow } from './windowGuard.js'
import { tellSavedFiles } from './savedFiles.js'
import { whenDevServerReady } from './shiroMain.js'
import Discord from './discord.js'
import Protocol from './protocol.js'
import Updater from './updater.js'
import Dialog from './dialog.js'
import Debug from './debugger.js'
import log from 'electron-log'
import { createWorkerExitRecord, afterEngineCrash, startsEngineAgain, createCrashCount, RAN_WELL_MS } from './workerExit.js'
import { loginItemToSave, readLoginItem } from './loginItem.js'
import { attachSeasonal } from './seasonal/index.js'
import { attachSyncplay } from './syncplay/index.js'
import { attachLocalIndex } from './localIndex/index.js'
import { attachRemoteHost } from './remoteHost/index.js'
import { attachLanSync } from './lanSync/index.js'
import { attachMpv } from './mpv/index.js'
import { ownLinks } from './ownLinks.js'
import { registerExtensionApprovals } from './extensionApprovals.js'
import { registerExtensionFetch, performExtensionFetch } from './extensionFetch.js'
import { notificationImageName } from './notificationImage.js'
import { tellPageClosing } from './closingWord.js'
import { askToSave, exitStep } from './exitStep.js'
import { markClosing } from './closingMark.js'
import { createWindowShow } from './windowShow.js'
import { webAddress, appLink } from '@/modules/outsideLinks.js'

const MAX_NOTIFICATION_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_NOTIFICATION_IMAGE_DIM = 8192
const MAX_NOTIFICATION_IMAGE_PIXELS = 25_000_000

function escapeXmlAttr (value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function escapeCdata (value) {
  return String(value ?? '').replace(/\]\]>/g, ']]]]><![CDATA[>')
}

function safeToastUri (raw) {
  const clean = webAddress(raw) || appLink(raw)
  return clean ? escapeXmlAttr(clean) : ''
}

function sanitizeToastOptions (raw) {
  if (!raw || typeof raw !== 'object') return {}
  const out = {}
  if (raw.title != null) out.title = escapeCdata(raw.title)
  if (raw.message != null) out.message = escapeCdata(raw.message)
  if (raw.attribution != null) out.attribution = escapeCdata(raw.attribution)
  if (typeof raw.icon === 'string' && raw.icon) out.icon = escapeXmlAttr(raw.icon)
  if (typeof raw.heroImg === 'string' && raw.heroImg) out.heroImg = escapeXmlAttr(raw.heroImg)
  if (typeof raw.inlineImg === 'string' && raw.inlineImg) out.inlineImg = escapeXmlAttr(raw.inlineImg)
  if (typeof raw.silent === 'boolean') out.silent = raw.silent
  if (raw.scenario === 'default' || raw.scenario === 'alarm' || raw.scenario === 'reminder' || raw.scenario === 'incomingCall') {
    out.scenario = raw.scenario
  }
  if (raw.duration === 'short' || raw.duration === 'long') out.duration = raw.duration
  const launchRaw = typeof raw.activation === 'string' ? raw.activation : raw.activation?.launch
  const safeLaunch = safeToastUri(launchRaw)
  if (safeLaunch) {
    out.activation = { type: 'protocol', launch: safeLaunch }
  }
  if (Array.isArray(raw.button)) {
    const buttons = []
    for (const btn of raw.button.slice(0, 5)) {
      if (!btn || typeof btn !== 'object') continue
      const text = typeof btn.text === 'string' ? btn.text.replace(/[\r\n\0]+/g, ' ').trim().slice(0, 80) : ''
      const actRaw = typeof btn.activation === 'string' ? btn.activation : btn.activation?.launch
      const safeAct = safeToastUri(actRaw)
      if (!text || !safeAct) continue
      buttons.push({ text, activation: { type: 'protocol', launch: safeAct } })
    }
    if (buttons.length) out.button = buttons
  }
  return out
}

// Electron's own warnings, printed only by a development build: its web security is off on purpose below (webSecurity: !development)
// and the page's two extra browser features are in use. A packaged app never prints them.
if (development) process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true'

function normalizedSeasonalProofSessionId (value) {
  const token = String(value || '').trim()
  return /^[A-Za-z0-9._:-]{8,160}$/.test(token) ? token : ''
}

export default class App {
  icon = nativeImage.createFromPath(join(__dirname, process.platform === 'win32' ? '/icon_filled.ico' : '/icon_filled.png'))
  trayIcon = process.platform === 'darwin' ? nativeImage.createFromPath(join(__dirname, '/trayMacOSTemplate.png')) : this.icon
  trayNotifyIcon = nativeImage.createFromPath(join(__dirname, process.platform === 'darwin' ? '/trayNotifyMacOSTemplate.png' : process.platform === 'win32' ? '/icon_filled_notify.ico' : '/icon_filled_notify.png'))

  timeouts = new Set()
  stateTimeout = null

  torrentLoad = null
  torrentPortRequest = null
  torrentPortRequestGeneration = -1
  torrentPortRequestEpoch = 0
  torrentPortRequestProofSessionId = ''
  torrentPortRequestHeartbeatDispatched = false
  torrentPortRequestCancel = null
  // The original's 3d22aa41: whether the download engine of this window ever connected. One that never did has nothing to save,
  // so quitting does not wait for it. Cleared only when the engine is replaced, so a reconnect of a live engine still waits.
  torrentAlive = false
  webtorrentGeneration = 0
  webtorrentWindow = this.makeWebTorrentWindow()

  isMinimized = false
  isFullScreen = false
  windowState = getWindowState()
  mainWindow = new BrowserWindow({
    ...this.windowState.bounds,
    minWidth: windowBounds.minWidth,
    minHeight: windowBounds.minHeight,
    frame: emulateMode ? true : process.platform === 'darwin',
    titleBarStyle: emulateMode ? 'default' : 'hidden',
    ...(!emulateMode && process.platform !== 'darwin' ? { titleBarOverlay: {
        color: 'rgba(47, 50, 65, 0)',
        symbolColor: '#eee',
        height: 28
      } } : {}),
    ...(instanceLabel ? { title: `Shiro (${instanceLabel})` } : {}),
    backgroundColor: resolveThemeBackgroundHex(store.get('presetTheme')),
    autoHideMenuBar: true,
    webPreferences: {
      webSecurity: !development,
      allowRunningInsecureContent: false,
      enableBlinkFeatures: 'FontAccess, AudioVideoTracks',
      backgroundThrottling: false,
      preload: join(__dirname, '/preload.js'),
      additionalArguments: [
        ...(development ? ['--shiro-dev'] : []),
        ...(emulateMode ? [`--shiro-emulate=${emulateMode}`] : [])
      ]
    },
    icon: this.icon,
    show: false
  })

  discord = new Discord(this.mainWindow)
  protocol = new Protocol(this.mainWindow)
  updater = new Updater(this.mainWindow, () => this.webtorrentWindow)
  debug = new Debug()
  dialog = new Dialog(this.debug)
  tray = new Tray(this.trayIcon)
  imageDir = join(app.getPath('userData'), 'Cache', 'Image_Data')
  close = false
  /** The page is drawn: the tray can show the window. */
  ready = false
  /** The window has been open since the app started. */
  shown = false
  windowShow = createWindowShow(process.argv.includes('--minimized'))
  notifications = {}

  constructor() {
    this.mainWindow.setMenuBarVisibility(false)
    if (emulateMode) {
      const baseUa = this.mainWindow.webContents.getUserAgent()
      const suffix = emulateMode === 'tv' ? ' Android TV; Leanback' : ' Android 14; Mobile'
      this.mainWindow.webContents.setUserAgent(`${baseUa}${suffix}`)
      this.mainWindow.on('page-title-updated', (e) => e.preventDefault())
      if (emulateMode === 'tv') {
        // Real 1080p/4K Android TVs render their UI in a 960x540 CSS viewport (2x/4x density).
        // Scale zoom dynamically so windowed (1280x720) and F11 fullscreen on any PC monitor match 960px CSS width
        // while keeping native physical resolution for libmpv video playback.
        const syncTvZoom = () => {
          if (this.destroyed || this.mainWindow.isDestroyed()) return
          const [cw] = this.mainWindow.getContentSize()
          if (!cw || cw <= 0) return
          const factor = Math.max(0.5, Math.min(4, cw / 960))
          this.mainWindow.webContents.setZoomFactor(factor)
        }
        this.mainWindow.webContents.on('did-finish-load', syncTvZoom)
        this.mainWindow.on('ready-to-show', syncTvZoom)
        this.mainWindow.on('resize', syncTvZoom)
        this.mainWindow.on('maximize', syncTvZoom)
        this.mainWindow.on('unmaximize', syncTvZoom)
        this.mainWindow.on('enter-full-screen', syncTvZoom)
        this.mainWindow.on('leave-full-screen', syncTvZoom)
      }
    }
    if (development) {
      this.mainWindow.webContents.on('before-input-event', (event, input) => {
        if (input.type !== 'keyDown') return
        if (emulateMode === 'tv' && input.key === 'F11') {
          event.preventDefault()
          this.mainWindow.setFullScreen(!this.mainWindow.isFullScreen())
          return
        }
        const isF12 = input.key === 'F12'
        const isCtrlShiftI = (input.control || input.meta) && input.shift && input.key.toLowerCase() === 'i'
        if (isF12 || isCtrlShiftI) {
          event.preventDefault()
          if (this.mainWindow.webContents.isDevToolsOpened()) this.mainWindow.webContents.closeDevTools()
          else this.mainWindow.webContents.openDevTools({ mode: 'detach' })
        }
      })
    }
    // The window shows only the app's own page: no new windows, and a link never takes this window (which holds the app's controls)
    // to another page. A web link opens in the system browser instead (windowGuard.js; security audit 2026-11-11).
    guardAppWindow(this.mainWindow.webContents, openOutside)
    tellSavedFiles(this.mainWindow.webContents)
    if (development) this.mainWindow.once('ready-to-show', () => this.pageDrawn())
    else ipcMain.on('common:windowReady', () => this.pageDrawn()) // HACK: Prevents the window from being shown while it's still loading. This is nice for production as the window can't be moved without the elements being rendered.
    ipcMain.handle('electron:getLoginItem', () => {
      try {
        return readLoginItem((options) => app.getLoginItemSettings(options))
      } catch {
        return { supported: false, openAtLogin: false, startMinimized: false }
      }
    })
    ipcMain.handle('electron:setLoginItem', (_event, opts = {}) => {
      try {
        const entry = loginItemToSave(opts)
        app.setLoginItemSettings(entry)
        return { ok: true, openAtLogin: entry.openAtLogin, startMinimized: entry.openAsHidden }
      } catch (err) {
        return { ok: false, error: String(err?.message || err) }
      }
    })
    ipcMain.on('electron:updateTrayStatus', (_event, status) => {
      if (status && typeof status === 'object') {
        this.updateTrayStatus({
          ...(status.activeDownloads !== undefined ? { activeDownloads: Math.max(0, Number(status.activeDownloads) || 0) } : {}),
          ...(status.pausedDownloads !== undefined ? { pausedDownloads: Math.max(0, Number(status.pausedDownloads) || 0) } : {})
        })
      }
    })
    ipcMain.on('electron:openTorrentDevTools', () => this.webtorrentWindow.webContents.openDevTools({ mode: 'detach' }))
    ipcMain.on('electron:openDevTools', ({ sender }) => sender.openDevTools({ mode: 'detach' }))
    ipcMain.on('electron:showTextContextMenu', ({ sender }, { editable, textField, hasSelection, canUndo, canRedo }) => {
      Menu.buildFromTemplate(editable ? [
        { role: 'undo', enabled: canUndo },
        { role: 'redo', enabled: canRedo },
        { type: 'separator' },
        { role: 'cut', enabled: hasSelection },
        { role: 'copy', enabled: hasSelection },
        { role: 'paste' },
        { role: 'delete', enabled: hasSelection },
        { type: 'separator' },
        { role: 'selectAll' }
      ] : [
        { role: 'copy', enabled: hasSelection },
        textField ? { role: 'selectAll' } : { label: 'Select All', click: () => sender.send('electron:onSelectContextText') }
      ]).popup({ window: this.mainWindow })
    })
    ipcMain.on('electron:hideWindow', () => this.mainWindow.hide())
    ipcMain.on('electron:setTheme', (event, preset, backgroundColor) => {
      if (!event?.sender || event.sender !== this.mainWindow?.webContents || event.senderFrame?.parent !== null) return
      const safePreset = sanitizePresetTheme(preset)
      store.set('presetTheme', safePreset)
      const bgHex = resolveThemeBackgroundHex(safePreset, backgroundColor)
      if (this.mainWindow && !this.mainWindow.isDestroyed()) {
        try { this.mainWindow.setBackgroundColor(bgHex) } catch {}
      }
    })
    // The viewer's answers about extensions: kept here, told to the app's own window only (extensionApprovals.js).
    const fromMainApp = (event) => !!this.mainWindow && !this.mainWindow.isDestroyed() && event.sender === this.mainWindow.webContents && !!event.senderFrame && event.senderFrame.parent === null
    registerExtensionApprovals({ ipcMain, folder: app.getPath('userData'), fromApp: fromMainApp })
    // Public-only CORS-free fetch proxy for extension workers in packaged production builds (webSecurity: true).
    const extFetchSession = session.fromPartition('shiro-ext-fetch')
    const extLookupImpl = async (host) => {
      if (typeof electronNet.resolveHost === 'function') {
        const resolved = await electronNet.resolveHost(host)
        const endpoints = Array.isArray(resolved?.endpoints) ? resolved.endpoints : []
        return endpoints.map((e) => ({ address: e.address }))
      }
      throw new Error('resolveHost unavailable')
    }
    const extProxyCheck = async (targetUrl) => {
      try {
        const proxy = await extFetchSession.resolveProxy(targetUrl)
        if (typeof proxy !== 'string' || !proxy.trim()) return false
        const parts = proxy.split(';').map((p) => p.trim()).filter(Boolean)
        return parts.length > 0 && parts.every((p) => !/^DIRECT$/i.test(p))
      } catch {
        return false
      }
    }
    this.extFetchDeps = {
      fetchImpl: (url, init) => extFetchSession.fetch(url, init),
      lookupImpl: extLookupImpl,
      proxyCheck: extProxyCheck
    }
    registerExtensionFetch({ ipcMain, fromApp: fromMainApp, ...this.extFetchDeps })
    ipcMain.on('electron:showAndFocus', () => this.showAndFocus())
    ipcMain.on('minimize', () => this.mainWindow?.minimize())
    ipcMain.on('webtorrent-uncaught', ({ sender }, text) => {
      const engine = this.webtorrentWindow
      if (engine && !engine.isDestroyed() && sender === engine.webContents) this.workerExit.noteError(text)
    })
    this.mainWindow.on('maximize', () => this.keepWindowState())
    this.mainWindow.on('unmaximize', () => this.keepWindowState())
    const minimize = (isMinimized) => {
      this.isMinimized = isMinimized
      if (this.mainWindow && !this.mainWindow.isDestroyed()) {
        this.mainWindow.webContents.send('electron:onMinimize', !isMinimized)
      }
    }
    ipcMain.handle('electron:isMinimized', () => this.isMinimized)
    this.mainWindow.on('minimize', () => minimize(true))
    this.mainWindow.on('hide', () => minimize(true))
    this.mainWindow.on('restore', () => minimize(false))
    this.mainWindow.on('show', () => minimize(false))
    // R483 "Keep playing in a small window": Chromium opens picture-in-picture only inside a user gesture, which a page's own
    // blur is not; told from here with executeJavaScript(..., true), the player's handler runs as one (look L0527).
    const windowFocus = (focused) => {
      const contents = this.mainWindow?.webContents
      if (!contents || contents.isDestroyed()) return
      contents.executeJavaScript(`window.dispatchEvent(new CustomEvent('shiro-window-focus', { detail: ${focused} }))`, true).catch(() => {})
    }
    this.mainWindow.on('blur', () => windowFocus(false))
    this.mainWindow.on('focus', () => windowFocus(true))
    const debounceState = () => {
      clearTimeout(this.stateTimeout)
      this.stateTimeout = setTimeout(() => this.keepWindowState(), 150)
      this.stateTimeout.unref?.()
    }
    this.mainWindow.on('resize', debounceState)
    this.mainWindow.on('move', debounceState)
    const fullScreen = (isFullScreen) => {
      this.isFullScreen = isFullScreen
      this.mainWindow.webContents.send('electron:onFullScreen', isFullScreen)
    }
    ipcMain.handle('electron:isFullScreen', () => this.isFullScreen)
    this.mainWindow.on('enter-full-screen', () => {
      fullScreen(true)
      debounceState()
    })
    this.mainWindow.on('leave-full-screen', () => {
      fullScreen(false)
      debounceState()
    })

    this.setWebTorrentWindow()

    this.mainWindow.on('closed', () => this.destroy())
    ipcMain.once('electron:Exit', () => this.destroy())
    this.mainWindow.on('close', (event) => {
      if (!this.exit) {
        event.preventDefault()
        this.showAndFocus()
        this.mainWindow.webContents.send('electron:onExitIntent')
      }
    })

    app.on('before-quit', e => {
      if (this.destroyed) return
      e.preventDefault()
      this.destroy()
    })

    powerMonitor.on('shutdown', e => {
      if (this.destroyed) return
      e.preventDefault()
      this.destroy()
    })

    powerMonitor.on('suspend', () => {
      if (this.destroyed) return
      try {
        if (this.mainWindow && !this.mainWindow.isDestroyed()) {
          this.mainWindow.webContents.send('common:onPowerSuspend')
        }
      } catch (_) {}
    })

    powerMonitor.on('resume', () => {
      if (this.destroyed) return
      try {
        if (this.mainWindow && !this.mainWindow.isDestroyed()) {
          this.mainWindow.webContents.send('common:onPowerResume')
        }
      } catch (_) {}
    })

    this.createTray()
    attachSeasonal(this)
    attachSyncplay(this)
    attachLocalIndex(this)
    attachRemoteHost(this)
    attachLanSync(this)
    attachMpv(this)

    fs.rmSync(this.imageDir, { recursive: true, force: true })
    ipcMain.on('electron:setUnreadCount', async (e, notificationCount) => {
      if (!fromMainApp(e)) return
      this.setTrayIcon(notificationCount)
    })
    ipcMain.on('common:notify', async (e, opts) => {
      if (!fromMainApp(e) || !opts || typeof opts !== 'object') return
      try {
        opts = ownLinks.mark(opts) // its own download buttons become one-time passes (common/modules/ownLinks.js)
        const safeGetImage = async (id, url, wideScreen = false) => {
          try { return await this.getImage(id, url, wideScreen) } catch { return null }
        }
        opts.icon = opts.icon ? ((await safeGetImage(opts.id, opts.icon)) || this.icon) : this.icon
        let notification
        if (process.platform === 'win32') {
          if (opts.heroImg) opts.heroImg = await safeGetImage(opts.id, opts.heroImg, true)
          if (opts.inlineImg) opts.inlineImg = await safeGetImage(opts.id, opts.inlineImg)
          notification = new Notification({ toastXml: toXmlString(sanitizeToastOptions(opts)) })
          notification.on('click', () => {
            this.showAndFocus()
            if (opts.activation?.launch) openNotificationLink(opts.activation.launch)
          })
        } else {
          const simpleOpts = { title: opts.title, body: opts.message, icon: opts.icon }
          if (process.platform === 'darwin' && opts.button && opts.button.length) simpleOpts.actions = opts.button.map(button => ({ type: 'button', text: button.text }))
          notification = new Notification(simpleOpts)
          notification.on('click', () => {
            if (opts.activation?.launch) openNotificationLink(opts.activation.launch) // a web address or the app's own link, nothing else
          })
          if (process.platform === 'darwin') {
            notification.on('action', (event, index) => {
              if (opts.button && opts.button[index]) openNotificationLink(opts.button[index].activation)
            })
          }
        }
        notification.show()
      } catch (err) {
        log.warn('[notify] failed to show notification:', err?.message || err)
      }
    })

    if (process.platform === 'win32') {
      app.setAppUserModelId('watch.shiro.app')
      // this message usually fires in dev-mode from the parent process
      process.on('message', data => {
        if (data === 'graceful-exit') this.destroy()
      })
      electronShutdownHandler.setWindowHandle(this.mainWindow.getNativeWindowHandle())
      electronShutdownHandler.blockShutdown('Saving your downloads...')
      electronShutdownHandler.on('shutdown', async () => {
        await this.destroy()
        electronShutdownHandler.releaseShutdown()
      })
    } else {
      process.on('SIGTERM', () => this.destroy())
    }

    // Webpack + Electron start together; stay hidden until WDS can serve the page.
    this.loadWindow(this.mainWindow, 'app.html').then(() => {
      if (development && !noAutoDevTools && !this.destroyed && !this.mainWindow.isDestroyed()) this.mainWindow.webContents.openDevTools({ mode: 'detach' })
    }).catch((e) => {
      console.error('Main window load failed:', e)
    })

    // The window's page ended by itself (a crash, no memory left): the app starts again, unless that keeps happening (workerExit.js).
    const crashes = createCrashCount(store)
    const ranWell = setTimeout(() => {
      this.timeouts.delete(ranWell)
      crashes.clear()
    }, RAN_WELL_MS)
    ranWell.unref?.()
    this.timeouts.add(ranWell)
    let pageGone = false
    this.mainWindow.webContents.on('render-process-gone', async (e, { reason }) => {
      if (pageGone || this.destroyed || reason === 'clean-exit') return
      pageGone = true
      clearTimeout(ranWell)
      log.error(`The app's window ended by itself: reason "${reason}"`)
      if (crashes.note()) {
        await dialog.showMessageBox({ message: 'Shiro keeps closing unexpectedly.', title: 'Shiro', detail: 'It stopped several times in a row, so it will close now. The help page with fixes opens in your browser.', icon: this.icon }).catch(() => {})
        shell.openExternal('https://github.com/4Lajf/Shiro#readme')
      } else {
        app.relaunch()
      }
      app.quit()
    })

    libraryFs.onAllowlistChange((allowlist) => {
      const bg = this.webtorrentWindow?.webContents
      if (bg && !bg.isDestroyed()) {
        try { bg.postMessage('main:allowlistUpdate', allowlist) } catch {}
      }
    })

    ipcMain.handle('torrent:portRequest', async (event, settings) => {
      if (event.sender !== this.mainWindow.webContents) throw new Error('Torrent port requests are restricted to the main renderer')
      await libraryFs.seedWebTorrentAllowlistOnce(settings)
      const proofSessionId = normalizedSeasonalProofSessionId(settings?.seasonalProofSessionId)
      // Only one renderer exists, so a single-flight handshake prevents retry/timeout
      // listeners from cross-wiring a later background heartbeat to an older MessagePort.
      // A worker replacement or renderer proof-session rotation is a different generation:
      // never make a reconnect wait on an old handshake initialized with another session id.
      if (
        this.torrentPortRequest &&
        this.torrentPortRequestGeneration === this.webtorrentGeneration &&
        this.torrentPortRequestProofSessionId === proofSessionId
      ) {
        return this.torrentPortRequest
      }
      // If an old renderer session has already consumed the worker's heartbeat, cancelling
      // its `torrentRequest` listener leaves the background with a live old client and no
      // heartbeat interval. The replacement request must explicitly restart that protocol.
      const restartBackgroundHandshake = !!(
        this.torrentPortRequest &&
        this.torrentPortRequestGeneration === this.webtorrentGeneration &&
        this.torrentPortRequestProofSessionId !== proofSessionId &&
        this.torrentPortRequestHeartbeatDispatched
      )
      this.torrentPortRequestCancel?.(new Error('WebTorrent port request was superseded by a new worker'))
      const generation = this.webtorrentGeneration
      const requestEpoch = ++this.torrentPortRequestEpoch
      const request = (async () => {
        // Dev race: webpack may not be ready when background.html first loads.
        await this.ensureWebTorrentLoaded()
        if (generation !== this.webtorrentGeneration || requestEpoch !== this.torrentPortRequestEpoch) {
          throw new Error('WebTorrent worker was replaced before its port connected')
        }
        const backgroundWindow = this.webtorrentWindow
        const background = backgroundWindow?.webContents
        if (!background || background.isDestroyed()) throw new Error('WebTorrent background window is unavailable')
        const { port1, port2 } = new MessageChannelMain()
        return new Promise((resolve, reject) => {
          let settled = false
          let timeout = null
          const cleanup = () => {
            clearTimeout(timeout)
            ipcMain.removeListener('webtorrent-heartbeat', onHeartbeat)
            ipcMain.removeListener('torrentRequest', onTorrentRequest)
            if (this.torrentPortRequestCancel === cancel) this.torrentPortRequestCancel = null
            if (this.torrentPortRequestEpoch === requestEpoch) this.torrentPortRequestHeartbeatDispatched = false
          }
          const fail = (error) => {
            if (settled) return
            settled = true
            cleanup()
            try { port1.close() } catch (_) {}
            try { port2.close() } catch (_) {}
            reject(error)
          }
          const cancel = (error = new Error('WebTorrent worker was replaced before its port connected')) => fail(error)
          this.torrentPortRequestCancel = cancel
          const onTorrentRequest = (requestEvent) => {
            if (requestEvent.sender !== background) return
            if (generation !== this.webtorrentGeneration || requestEpoch !== this.torrentPortRequestEpoch || this.webtorrentWindow !== backgroundWindow) {
              fail(new Error('WebTorrent worker was replaced before its port connected'))
              return
            }
            if (event.sender.isDestroyed()) {
              fail(new Error('Main renderer closed before WebTorrent connected'))
              return
            }
            if (settled) return
            settled = true
            cleanup()
            background.postMessage('torrent:port', null, [port1])
            event.sender.postMessage('electron:torrentPort', null, [port2])
            this.torrentAlive = true
            resolve()
          }
          const onHeartbeat = (heartbeatEvent) => {
            if (heartbeatEvent.sender !== background || settled) return
            if (generation !== this.webtorrentGeneration || requestEpoch !== this.torrentPortRequestEpoch || this.webtorrentWindow !== backgroundWindow) {
              fail(new Error('WebTorrent worker was replaced before its port connected'))
              return
            }
            ipcMain.removeListener('webtorrent-heartbeat', onHeartbeat)
            this.torrentPortRequestHeartbeatDispatched = true
            ipcMain.on('torrentRequest', onTorrentRequest)
            const payload = settings && typeof settings === 'object'
              ? { ...settings, _mainAllowlist: libraryFs.getWebTorrentAllowlist(), _dataFolder: app.getPath('userData') }
              : { _mainAllowlist: libraryFs.getWebTorrentAllowlist(), _dataFolder: app.getPath('userData') }
            background.postMessage('main-heartbeat', payload)
          }
          timeout = setTimeout(() => fail(new Error('WebTorrent heartbeat timeout: background window did not start')), 20_000)
          timeout.unref?.()
          ipcMain.on('webtorrent-heartbeat', onHeartbeat)
          // Listener first, restart second: a reloaded worker may resume its heartbeat
          // immediately, and that signal must belong to this session rather than be lost.
          if (restartBackgroundHandshake) background.postMessage('torrent:reload', null)
        })
      })()
      this.torrentPortRequest = request
      this.torrentPortRequestGeneration = generation
      this.torrentPortRequestProofSessionId = proofSessionId
      this.torrentPortRequestHeartbeatDispatched = false
      try {
        return await request
      } finally {
        if (this.torrentPortRequest === request) {
          this.torrentPortRequest = null
          this.torrentPortRequestGeneration = -1
          this.torrentPortRequestProofSessionId = ''
          this.torrentPortRequestHeartbeatDispatched = false
        }
      }
    })
    ipcMain.on('torrent:reload', () => {
      if (this.destroyed || this.mainWindow?.isDestroyed() || this.webtorrentWindow?.isDestroyed()) return
      this.webtorrentWindow.webContents.postMessage('torrent:reload', null)
    })

    const openAuthorizedLocalVideo = async (real) => {
      let st
      try {
        st = await fs.promises.stat(real)
        if (!st.isFile()) return { ok: false, error: 'Not a video file' }
      } catch {
        return { ok: false, code: 'not-found', error: 'Video file could not be found on disk' }
      }
      if (!this.webtorrentWindow || this.webtorrentWindow.isDestroyed()) {
        this.setWebTorrentWindow()
      }
      if (this.torrentLoad) {
        try { await this.torrentLoad } catch {}
      }
      if (!this.webtorrentWindow || this.webtorrentWindow.isDestroyed()) {
        return { ok: false, error: 'Playback worker is unavailable' }
      }
      const payload = { path: real, name: basename(real), size: st.size }
      this.webtorrentWindow.webContents.send('local:open', payload)
      return { ok: true, ...payload }
    }

    // Stream an authorized local video file (Library folder or native video picker) through the background worker.
    ipcMain.handle('common:openLocalVideo', async (event, filePath) => {
      if (event.sender !== this.mainWindow?.webContents || !event.senderFrame || event.senderFrame.parent !== null) {
        return { ok: false, error: 'Unauthorized sender' }
      }
      const check = await libraryFs.isAllowedVideoPathReal(filePath)
      if (check.notFound) {
        return { ok: false, code: 'not-found', error: 'Video file could not be found on disk' }
      }
      if (!check.allowed || !check.realPath) {
        return { ok: false, code: 'not-allowed', error: 'That file is outside your Library folders. Use "Open video file" to pick it directly.' }
      }
      return openAuthorizedLocalVideo(check.realPath)
    })

    // Stream a video file dropped by the user onto the main window (path extracted from a trusted drop via preload webUtils).
    ipcMain.handle('common:openDroppedVideo', async (event, filePath) => {
      if (event.sender !== this.mainWindow?.webContents || !event.senderFrame || event.senderFrame.parent !== null) {
        return { ok: false, error: 'Unauthorized sender' }
      }
      if (!filePath || typeof filePath !== 'string' || !filePath.trim()) {
        return { ok: false, error: 'No video file dropped' }
      }
      let real
      try {
        real = await fs.promises.realpath(resolvePath(filePath))
      } catch {
        return { ok: false, code: 'not-found', error: 'Video file could not be found on disk' }
      }
      // Register on the read-only playback allowlist only (never widens delete roots) and validate video extension.
      const registered = libraryFs.registerPickedVideoFile(real)
      if (!registered) {
        return { ok: false, error: 'Unsupported video file type' }
      }
      return openAuthorizedLocalVideo(registered)
    })

    // Open AniList / MyAnimeList OAuth in the user's real system browser so saved logins,
    // Google/Apple OAuth, and MAL's Google reCAPTCHA work natively; the redirect comes back
    // via the registered `shiro://alauth` / `shiro://malauth` protocol handler (guarded by signInGate).
    // When running in an isolated profile (`--user-data-dir=`, `SHIRO_EMULATE=mobile|tv`, or dev `SHIRO_USER_DATA_DIR`),
    // `registerDefaultProtocols()` skips touching the OS `shiro://` handler so another Shiro PC instance
    // would otherwise intercept the OS callback. Open an isolated in-app auth window that captures the
    // `shiro://alauth` / `shiro://malauth` redirect and returns it directly to this window.
    ipcMain.handle('common:linkAccount', async (event, url) => {
      if (!fromMainApp(event)) {
        throw new Error('common:failedAccount')
      }
      let parsedUrl
      try {
        parsedUrl = new URL(String(url || ''))
      } catch {
        throw new Error('common:failedAccount')
      }
      const allowedHosts = new Set(['anilist.co', 'www.anilist.co', 'myanimelist.net', 'www.myanimelist.net'])
      if (parsedUrl.protocol !== 'https:' || !allowedHosts.has(parsedUrl.hostname.toLowerCase())) {
        throw new Error('common:failedAccount')
      }
      const isIsolatedProfile = Boolean(
        process.argv.some((arg) => typeof arg === 'string' && arg.startsWith('--user-data-dir='))
        || emulateMode
        || (development && (process.env.SHIRO_USER_DATA_DIR || '').trim())
      )
      if (!isIsolatedProfile) {
        await shell.openExternal(parsedUrl.toString())
        return null
      }
      return await new Promise((resolve, reject) => {
        let settled = false
        const finish = (tokenUri, err) => {
          if (settled) return
          settled = true
          try { if (!authWin.isDestroyed()) authWin.close() } catch {}
          if (err) reject(err)
          else resolve(tokenUri)
        }
        const authWin = new BrowserWindow({
          parent: this.mainWindow && !this.mainWindow.isDestroyed() ? this.mainWindow : undefined,
          width: 520,
          height: 740,
          show: true,
          autoHideMenuBar: true,
          backgroundColor: sanitizePresetTheme(store.get('presetTheme')) === 'default-amoled' ? '#000000' : '#111317',
          title: 'Sign in',
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            partition: 'persist:shiro-oauth'
          }
        })
        const cleanUa = authWin.webContents.getUserAgent()
          .replace(/\s*Electron\/[^\s]+/gi, '')
          .replace(/\s*Shiro\/[^\s]+/gi, '')
        authWin.webContents.setUserAgent(cleanUa)
        const callbackRx = /^shiro:\/\/(?:alauth|malauth)(?:[/?#]|$)/i
        const handleCallback = (e, targetUrl) => {
          if (typeof targetUrl === 'string' && callbackRx.test(targetUrl)) {
            e.preventDefault()
            finish(targetUrl, null)
          }
        }
        authWin.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
          if (typeof targetUrl === 'string' && callbackRx.test(targetUrl)) {
            finish(targetUrl, null)
            return { action: 'deny' }
          }
          if (typeof targetUrl === 'string' && /^https:\/\//i.test(targetUrl)) {
            return { action: 'allow' }
          }
          return { action: 'deny' }
        })
        authWin.webContents.on('will-redirect', handleCallback)
        authWin.webContents.on('will-navigate', handleCallback)
        authWin.on('closed', () => finish(null, new Error('common:failedAccount')))
        authWin.loadURL(parsedUrl.toString()).catch(() => finish(null, new Error('common:failedAccount')))
      })
    })

    ipcMain.on('common:quitAndInstall', async (event) => {
      if (!fromMainApp(event)) return
      if (!this.updater.hasUpdate) return this.updater.nothingToInstall() // the window waits for an answer
      if (await this.updater.readyToInstall()) this.destroy(true)
    })
  }

  makeWebTorrentWindow() {
    const engine = new BrowserWindow({
      webPreferences: {
        webSecurity: !development,
        allowRunningInsecureContent: false,
        nodeIntegration: true,
        contextIsolation: false,
        backgroundThrottling: false
      },
      show: false
    })
    // The hidden engine window has the whole system's access: it never opens a window or leaves its own page (windowGuard.js).
    guardAppWindow(engine.webContents)
    return engine
  }

  webTorrentCrashes = 0
  webTorrentRest = null
  /** Why the torrent engine's process ended, for the app's log (workerExit.js). It decides nothing. */
  workerExit = createWorkerExitRecord()

  pageUrl (file) {
    const devPort = Number(process.env.SHIRO_DEV_PORT) || 5000
    return development ? `http://localhost:${devPort}/${file}` : `file://${join(__dirname, `/${file}`)}`
  }

  /** Load a BrowserWindow; in dev, wait for WDS once then load (no failed-load spam). */
  async loadWindow (win, file) {
    if (development) await whenDevServerReady()
    if (!win || win.isDestroyed()) return
    await win.loadURL(this.pageUrl(file))
  }

  async ensureWebTorrentLoaded () {
    if (!this.webtorrentWindow || this.webtorrentWindow.isDestroyed()) {
      this.webtorrentWindow = this.makeWebTorrentWindow()
    }
    await this.loadWindow(this.webtorrentWindow, 'background.html')
  }

  setWebTorrentWindow(crashed = false) {
    if (crashed) log.warn(this.workerExit.describeRestart(this.webTorrentCrashes + 1, this.webTorrentCrashes + 1 < 5))
    if (!crashed || ++this.webTorrentCrashes < 5) {
      if (crashed) {
        // A port handshake is bound to the old hidden window. Reject it before replacing the
        // window so the renderer immediately retries against the new worker rather than
        // inheriting an old heartbeat timeout or accepting its late MessagePort.
        this.webtorrentGeneration += 1
        this.torrentAlive = false
        this.torrentPortRequestEpoch += 1
        this.torrentPortRequestCancel?.(new Error('WebTorrent worker crashed while its port was connecting'))
        this.torrentPortRequestCancel = null
        this.torrentPortRequest = null
        this.torrentPortRequestGeneration = -1
        this.torrentPortRequestProofSessionId = ''
        this.torrentPortRequestHeartbeatDispatched = false
        const timeout = setTimeout(() => {
          this.timeouts.delete(timeout)
          if (this.webTorrentCrashes < 5) this.webTorrentCrashes = 0
        }, 60_000)
        timeout.unref?.()
        this.timeouts.add(timeout)
        // The new one takes its place first, so the old one's end is not taken for an engine that stopped.
        const old = this.webtorrentWindow
        this.webtorrentWindow = this.makeWebTorrentWindow()
        try {
          if (old && !old.isDestroyed()) {
            old.removeAllListeners('closed')
            old.destroy()
          }
        } catch {}
      }
      this.workerExit.noteStart()
      this.torrentLoad = this.ensureWebTorrentLoaded().then(() => {
        if (development && !noAutoDevTools && !this.destroyed && !this.mainWindow?.isDestroyed() && this.webtorrentWindow && !this.webtorrentWindow.isDestroyed()) {
          this.webtorrentWindow.webContents.openDevTools({ mode: 'detach' })
        }
      }).catch((e) => {
        console.error('WebTorrent background load failed:', e)
        throw e
      })
      if (crashed) this.mainWindow.webContents.send('torrent:onCrash')
      this.webtorrentWindow.on('closed', () => this.destroy())
      const engine = this.webtorrentWindow
      engine.webContents.on('render-process-gone', async (e, details) => {
        const again = startsEngineAgain({ quitting: this.destroyed, current: this.webtorrentWindow === engine })
        log.error(this.workerExit.describeExit(details, again && this.webTorrentCrashes + 1 < 5))
        if (again) this.setWebTorrentWindow(true)
      })
    } else if (crashed && !this.webTorrentRest) {
      // Five crashes within a minute: the engine rests, then is started again with a fresh count. It stayed off until the app
      // was restarted (workerExit.js `afterEngineCrash`).
      const next = afterEngineCrash(this.webTorrentCrashes)
      if (next.restart === 'after') {
        const rest = setTimeout(() => {
          this.timeouts.delete(rest)
          this.webTorrentRest = null
          if (this.destroyed || this.mainWindow?.isDestroyed?.()) return
          this.webTorrentCrashes = 0
          this.setWebTorrentWindow(true)
        }, next.ms)
        rest.unref?.()
        this.webTorrentRest = rest
        this.timeouts.add(rest)
      }
    }
  }

  destroyed = false
  async destroy(forceRunAfter = false) {
    if (this.destroyed) return
    this.destroyed = true
    this.exit = true
    if (!forceRunAfter) await exitStep('closing mark', () => markClosing(app.getPath('userData'))) // an update starts the app again by itself
    await exitStep('updater', () => this.updater.destroy())
    // The page says its last word while the engine below shuts down: a Watch Together host tells its members it leaves.
    const pageTold = exitStep('last word of the page', () => tellPageClosing({ window: this.mainWindow, ipc: ipcMain }))
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      clearTimeout(this.stateTimeout)
      await exitStep('window position', () => this.keepWindowState())
      await exitStep('window', () => {
        this.mainWindow.hide()
        this.mainWindow.webContents?.closeDevTools?.()
      })
    }
    await exitStep('tray', () => this.tray?.destroy())
    for (const timeout of this.timeouts) clearTimeout(timeout)
    this.timeouts.clear()
    await exitStep('trailer server', () => { youtubeServer?.close?.() })
    await exitStep('release index', () => this.localIndex?.destroy?.())
    await exitStep('remote host', () => this.remoteHost?.destroy?.())
    await exitStep('home network sync', () => this.lanSync?.destroy?.())
    await exitStep('player', () => this.mpv?.destroy?.())
    try {
      if (this.mainWindow && !this.mainWindow.isDestroyed() && this.mainWindow.webContents && !this.mainWindow.webContents.isDestroyed()) {
        const contents = this.mainWindow.webContents
        await askToSave({ contents, ipc: ipcMain, answer: 'electron:cacheFlushed', ask: () => contents.send('electron:onFlushCache') })
      }
    } catch {} // The renderer may already be gone during a forced shutdown.
    try {
      if (this.webtorrentWindow && !this.webtorrentWindow.isDestroyed()) { // WebTorrent shouldn't ever be destroyed before main, but it's better to be safe.
        await exitStep('engine developer tools', () => this.webtorrentWindow.webContents?.closeDevTools?.())
        const engine = this.webtorrentWindow.webContents
        const tell = () => engine?.postMessage('destroy', null)
        // An engine that never connected may never answer and has nothing to save: no wait (the original's 3d22aa41).
        if (this.torrentAlive && engine) await askToSave({ contents: engine, ipc: ipcMain, answer: 'destroyed', ask: tell })
        else tell()
      }
    } catch {} // WebTorrent crashed... prevents hanging infinitely.
    await pageTold
    const installs = forceRunAfter && await exitStep('update', async () => await this.updater.readyToInstall() && this.updater.install(forceRunAfter), 0)
    if (!installs) app.quit()
  }

  imageCache = new Map()
  static probeImageDimensions (buf) {
    if (!buf || buf.length < 10) return null
    // PNG: 8-byte signature + IHDR chunk (width @ 16, height @ 20)
    if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
    }
    // GIF: GIF87a / GIF89a (width @ 6, height @ 8 LE)
    if (buf.length >= 10 && buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) {
      return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) }
    }
    // BMP: 'BM' (width @ 18, height @ 22 signed LE)
    if (buf.length >= 26 && buf[0] === 0x42 && buf[1] === 0x4d) {
      return { width: Math.abs(buf.readInt32LE(18)), height: Math.abs(buf.readInt32LE(22)) }
    }
    // JPEG: scan SOF0..SOF15 markers (excluding DHT/JPG/DAC: C4, C8, CC)
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let off = 2
      while (off + 4 < buf.length) {
        if (buf[off] !== 0xff) break
        while (off < buf.length && buf[off] === 0xff) off++
        if (off >= buf.length) break
        const marker = buf[off++]
        if (marker === 0xd9 || marker === 0xda) break
        if (off + 2 > buf.length) break
        const segLen = buf.readUInt16BE(off)
        if (segLen < 2 || off + segLen > buf.length) break
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc && segLen >= 7) {
          return { height: buf.readUInt16BE(off + 3), width: buf.readUInt16BE(off + 5) }
        }
        off += segLen
      }
    }
    // WebP: RIFF....WEBP
    if (buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
      const chunk = buf.toString('ascii', 12, 16)
      if (chunk === 'VP8X' && buf.length >= 30) {
        const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16))
        const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16))
        return { width: w, height: h }
      }
      if (chunk === 'VP8 ' && buf.length >= 30) {
        return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff }
      }
      if (chunk === 'VP8L' && buf.length >= 25) {
        const bits = buf.readUInt32LE(21)
        return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
      }
    }
    return null
  }
  async getImage(id, url, wideScreen) {
    const cacheKey = `${id}_${url}_${wideScreen}`
    if (this.imageCache.has(cacheKey)) return this.imageCache.get(cacheKey)
    const res = await performExtensionFetch(url, { timeoutMs: 8_000, maxBodyBytes: MAX_NOTIFICATION_IMAGE_BYTES }, this.extFetchDeps || {})
    if (!res.ok || !res.body?.byteLength) return null
    const rawBuf = Buffer.from(res.body)
    const probed = App.probeImageDimensions(rawBuf)
    if (probed && (!probed.width || !probed.height || probed.width > MAX_NOTIFICATION_IMAGE_DIM || probed.height > MAX_NOTIFICATION_IMAGE_DIM || probed.width * probed.height > MAX_NOTIFICATION_IMAGE_PIXELS)) {
      return null
    }
    const imagePath = join(this.imageDir, notificationImageName(id, url, Boolean(wideScreen))) // a name the app makes, nothing of the address (notificationImage.js)
    const image = await Jimp.read(rawBuf)
    const { width, height } = image.bitmap
    if (!width || !height || width > MAX_NOTIFICATION_IMAGE_DIM || height > MAX_NOTIFICATION_IMAGE_DIM || width * height > MAX_NOTIFICATION_IMAGE_PIXELS) {
      return null
    }
    if (wideScreen) {
      let adjWidth, adjHeight
      if (width / height > (16 / 9)) {
        adjWidth = Math.floor(height * (16 / 9))
        image.crop((width - adjWidth) / 2, 0, adjWidth, height)
      } else {
        adjHeight = Math.floor(width / (16 / 9))
        image.crop(0, (height - adjHeight) / 2, width, adjHeight)
      }
      await image.resize(adjWidth || width, adjHeight || height, Jimp.RESIZE_BEZIER).writeAsync(imagePath)
    } else {
      const squareRatio = Math.min(width, height)
      await image.crop((width - squareRatio) / 2, (height - squareRatio) / 2, squareRatio, squareRatio).resize(128, 128, Jimp.RESIZE_BEZIER).writeAsync(imagePath)
    }
    this.imageCache.set(cacheKey, imagePath)
    const timeout = setTimeout(() => {
      this.timeouts.delete(timeout)
      fs.unlink(imagePath, (error) => {
        if (!error || error.code === 'ENOENT') this.imageCache.delete(cacheKey)
      })
    }, 90_000)
    timeout.unref?.()
    this.timeouts.add(timeout)
    return imagePath
  }

  notificationCount = 0
  setTrayIcon(notificationCount, verify) {
    if (this.destroyed) return
    if (!this.tray || this.tray.isDestroyed()) {
      this.tray = new Tray(this.trayIcon)
      this.createTray()
    }
    if (!verify) this.notificationCount = notificationCount
    if (this.notificationCount <= 0 || !this.notificationCount) {
      this.tray.setImage(this.trayIcon)
      this.mainWindow.setOverlayIcon(null, '')
    } else {
      this.mainWindow.setOverlayIcon(nativeImage.createFromPath(join(__dirname, `/icon_filled_notify_${this.notificationCount < 10 ? this.notificationCount : `filled`}.png`)), `${this.notificationCount} Unread Notifications`)
      this.tray.setImage(this.trayNotifyIcon)
    }
  }
  trayStatus = {
    remoteRunning: false,
    connectedDevices: 0,
    activeDownloads: 0,
    pausedDownloads: 0
  }

  updateTrayStatus(patch = {}) {
    if (this.destroyed || !patch || typeof patch !== 'object') return
    this.trayStatus = { ...this.trayStatus, ...patch }
    this.setTrayMenu()
  }

  createTray() {
    if (this.destroyed) return
    this.tray.setToolTip(instanceLabel ? `Shiro (${instanceLabel})` : 'Shiro')
    this.setTrayMenu()
    this.tray.on('click', () => this.showAndFocus())
  }
  setTrayMenu() {
    if (this.destroyed || !this.tray || this.tray.isDestroyed()) return
    const ts = this.trayStatus || {}
    const remoteLabel = ts.remoteRunning
      ? `Remote Host: On (${ts.connectedDevices || 0} device${(ts.connectedDevices || 0) === 1 ? '' : 's'})`
      : 'Remote Host: Off'
    const dlCount = Number(ts.activeDownloads) || 0
    const pausedCount = Number(ts.pausedDownloads) || 0
    const dlLabel = dlCount > 0
      ? `Downloads: ${dlCount} active${pausedCount > 0 ? ` (${pausedCount} paused)` : ''}`
      : 'Downloads: Idle'
    const tooltipParts = [instanceLabel ? `Shiro (${instanceLabel})` : 'Shiro']
    if (ts.remoteRunning) tooltipParts.push(`Remote Host (${ts.connectedDevices || 0} devices)`)
    if (dlCount > 0) tooltipParts.push(`${dlCount} downloads`)
    try { this.tray.setToolTip(tooltipParts.join(' | ')) } catch {}

    const sendTrayAction = (action) => {
      if (!this.mainWindow || this.mainWindow.isDestroyed()) return
      try { this.mainWindow.webContents.send('electron:trayAction', action) } catch {}
    }

    this.tray.setContextMenu(Menu.buildFromTemplate([
      { label: instanceLabel ? `Shiro (${instanceLabel})` : 'Shiro', enabled: false },
      { label: remoteLabel, enabled: false },
      { label: dlLabel, enabled: false },
      ...(this.ready ? [
          { type: 'separator' },
          { label: 'Show Shiro', click: () => this.showAndFocus() },
          { label: 'Restore Window', click: () => this.restoreWindow() },
          ...(dlCount > 0 ? [
            { type: 'separator' },
            ...(pausedCount < dlCount ? [{ label: 'Pause All Downloads', click: () => sendTrayAction('pauseAllDownloads') }] : []),
            ...(pausedCount > 0 ? [{ label: 'Resume All Downloads', click: () => sendTrayAction('resumeAllDownloads') }] : [])
          ] : [])
        ]
        : []),
      { type: 'separator' },
      { label: 'Quit', click: () => this.destroy() }
    ]))
  }

  /** Where the window is, for the next start. One never opened (started minimized) is not maximized yet, and how the viewer left it was lost. */
  keepWindowState() {
    if (this.shown) saveWindowState(this.mainWindow)
  }

  restoreWindow() {
    if (this.destroyed || this.mainWindow?.isDestroyed()) return
    const defaultBounds = getDefaultBounds()
    const resetBounds = () => {
      if (this.destroyed || this.mainWindow.isDestroyed()) return
      this.windowState = { bounds: defaultBounds, isMaximized: false } // a window never opened yet opens there, not where it last was
      this.mainWindow.unmaximize()
      this.mainWindow.setBounds(defaultBounds)
      /** HACK: Electron doesn't handle DPI scaling differences between monitors very well so we have to set the bounds twice... */
      setImmediate(() => {
        if (this.destroyed || this.mainWindow.isDestroyed()) return
        this.mainWindow.setBounds(defaultBounds)
        saveWindowState(this.mainWindow)
        this.showAndFocus()
      })
    }
    if (this.mainWindow.isFullScreen()) {
      this.mainWindow.once('leave-full-screen', resetBounds)
      this.mainWindow.setFullScreen(false)
    } else resetBounds()
  }

  pageDrawn() {
    if (this.destroyed) return
    if (!this.ready) {
      this.ready = true
      this.setTrayMenu()
    }
    if (this.windowShow.pageDrawn()) this.showAndFocus()
  }

  showAndFocus() {
    if (this.destroyed || !this.windowShow.ask()) return
    if (!this.shown) {
      this.shown = true
      this.mainWindow.setBounds(this.windowState.bounds)
      if (this.windowState.isMaximized && emulateMode !== 'mobile') this.mainWindow.maximize()
    }
    if (this.mainWindow.isMinimized()) {
      this.mainWindow.restore()
    } else if (!this.mainWindow.isVisible()) {
      this.mainWindow.show()
    } else {
      this.mainWindow.moveTop()
    }
    this.mainWindow.focus()
    this.setTrayIcon(0, true)
  }
}