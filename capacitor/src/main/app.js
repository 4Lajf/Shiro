import { LocalNotifications } from '@capacitor/local-notifications'
import { Browser } from '@capacitor/browser'
import { SystemBars, SystemBarType } from '@capacitor/core'
import { SplashScreen } from '@capacitor/splash-screen'
import { Keyboard } from '@capacitor/keyboard'
import { NodeJS } from 'capacitor-nodejs'
import { App as Capacitor } from '@capacitor/app'

import '../preload/preload.js'
import Protocol from './protocol.js'
import Updater from './updater.js'
import Debug from './debugger.js'
import Dialog from './dialog.js'

import { development, loadingClient } from './util.js'
import { ipcWire } from './ipc.js'
import { nextNotificationId } from './notificationIds.js'
import { SUPPORTS } from './support.js'

export default class App {
  protocol = new Protocol()
  updater = new Updater('4Lajf', 'Shiro')
  debug = new Debug()
  dialog = new Dialog(this.debug)

  nodeStarted = false
  ready = null

  ensureNodeStarted() {
    if (this.ready) return this.ready
    this.nodeStarted = true
    const maxOldSpaceMb = SUPPORTS.isTV ? 96 : 256
    // CapacitorNodeJS.start() blocks in Java on node::Start() and only resolves when Node exits,
    // so launch it fire-and-forget and await NodeJS.whenReady() for readiness.
    NodeJS.start({
      env: {
        NODE_OPTIONS: `--max-old-space-size=${maxOldSpaceMb}`
      }
    }).catch((err) => {
      if (!/already been started/i.test(String(err?.message || err || ''))) {
        console.warn('[NodeJS] manual start warning:', err)
      }
    })
    this.ready = (async () => {
      for (let attempt = 0; attempt < 10; attempt++) {
        try {
          await NodeJS.whenReady()
          return
        } catch (err) {
          if (/not been started/i.test(String(err?.message || err || '')) && attempt < 9) {
            await new Promise((resolve) => setTimeout(resolve, 50))
            continue
          }
          throw err
        }
      }
    })()
    return this.ready
  }

  canNotify = false
  notifyTypes = [
    {
      id: 'view_anime',
      actions: [{ id: 'view_anime', title: 'View Anime' }]
    },
    {
      id: 'start_watching',
      actions: [{ id: 'watch_anime', title: 'Start Watching' }, { id: 'view_anime', title: 'View Anime' }]
    },
    {
      id: 'continue_watching',
      actions: [{ id: 'watch_anime', title: 'Resume' }, { id: 'view_anime', title: 'View Anime' }]
    },
    {
      id: 'watch_now',
      actions: [{ id: 'watch_anime', title: 'Watch' }, { id: 'view_anime', title: 'View Anime' }]
    },
    {
      id: 'update_app',
      actions: [{ id: 'update_now', title: 'Update Now' }, { id: 'whats_new', title: `What's New` }]
    }
  ]

  constructor() {
    if (!SUPPORTS.isPhone) {
      SystemBars.hide({ bar: SystemBarType.StatusBar })
      Keyboard.addListener('keyboardWillHide', () => SystemBars.hide({ bar: SystemBarType.StatusBar }))
      Capacitor.addListener('appStateChange', (state) => {
        if (state.isActive) SystemBars.hide({ bar: SystemBarType.StatusBar })
      })
    } else {
      SystemBars.show({ bar: SystemBarType.StatusBar })
    }
    if (development) SplashScreen.hide()
    else ipcWire.once('common:windowReady', () => setTimeout(() => SplashScreen.hide({ fadeOutDuration: 200 }), 150).unref?.()) // HACK: Prevents the window from being shown while it's still loading. This is nice for production as the window can't be moved without the elements being rendered.

    // On Android TV, defer spawning nodejs-mobile until a local torrent stream is actually requested so 1–2 GB RAM TV sticks
    // keep ~50 MB of V8 heap free during cold boot and PC-paired remote streaming. Resolve loadingClient on windowReady so shiro://
    // deep links and Android TV Watch Next intents never block waiting on Node.
    if (SUPPORTS.isTV) {
      ipcWire.once('common:windowReady', () => loadingClient.resolve())
    } else {
      this.ensureNodeStarted().catch(() => {})
    }

    // Receives log events bridged from webtorrent.js stderr/stdout.
    NodeJS.addListener('torrent:log', ({ args }) => {
      const { level, message } = args[0]
      level === 'error' ? console.error(message) : console.debug(message)
    })

    let ipcListenerHandle = null
    let hbListenerHandle = null
    let reqListenerHandle = null
    ipcWire.handle('torrent:portRequest', async (event, settings) => {
      try { (await ipcListenerHandle)?.remove?.() } catch {}
      try { (await hbListenerHandle)?.remove?.() } catch {}
      try { (await reqListenerHandle)?.remove?.() } catch {}
      ipcListenerHandle = null
      hbListenerHandle = null
      reqListenerHandle = null
      const port = {
        onmessage: cb => {
          ipcListenerHandle = NodeJS.addListener('ipc', ({ args }) => cb(args[0]))
        },
        postMessage: (data, b) => {
          NodeJS.send({ eventName: 'ipc', args: [{ data }] })
        }
      }
      await this.ensureNodeStarted()
      NodeJS.send({ eventName: 'port-init', args: [] })
      let stethoscope = true
      return new Promise(resolve => {
        hbListenerHandle = NodeJS.addListener('webtorrent-heartbeat', () => {
          if (stethoscope) {
            stethoscope = false
            const doneHb = hbListenerHandle
            hbListenerHandle = null
            Promise.resolve(doneHb).then(h => h?.remove?.()).catch(() => {})
            NodeJS.send({ eventName: 'main-heartbeat', args: [settings] })
            reqListenerHandle = NodeJS.addListener('torrentRequest', () => {
              const doneReq = reqListenerHandle
              reqListenerHandle = null
              Promise.resolve(doneReq).then(h => h?.remove?.()).catch(() => {})
              NodeJS.send({ eventName: 'torrentPort', args: [] })
              resolve(port)
            })
            loadingClient.resolve()
          }
        })
      })
    })
    ipcWire.on('torrent:reload', () => {
      if (this.nodeStarted) NodeJS.send({ eventName: 'torrent:reload', args: [] }).catch(() => {})
    })

    if (!SUPPORTS.isTV) {
      let localIndexSeq = 0
      /** @type {Map<string, { resolve: Function, reject: Function, timer: any }>} */
      const pendingLocalIndex = new Map()
      NodeJS.addListener('localIndex:res', ({ args }) => {
        const msg = args?.[0]
        if (!msg?.reqId) return
        const entry = pendingLocalIndex.get(msg.reqId)
        if (!entry) return
        clearTimeout(entry.timer)
        pendingLocalIndex.delete(msg.reqId)
        if (msg.error) entry.reject(new Error(String(msg.error)))
        else entry.resolve(msg.result)
      })
      NodeJS.addListener('localIndex:status', ({ args }) => {
        if (args?.[0]) ipcWire.send('localIndex:status', args[0])
      })
      NodeJS.addListener('localIndex:progress', ({ args }) => {
        if (args?.[0]) ipcWire.send('localIndex:progress', args[0])
      })
      NodeJS.addListener('localIndex:buildRequest', ({ args }) => {
        if (args?.[0]) ipcWire.send('localIndex:buildRequest', args[0])
      })
      ipcWire.handle('localIndex:invoke', async (_event, { method, payload } = {}) => {
        await this.ensureNodeStarted()
        const reqId = `li-${++localIndexSeq}-${Date.now()}`
        const timeoutMs = (method === 'configure' && payload?.waitForSeed) ? 1_800_000 : 30_000
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            pendingLocalIndex.delete(reqId)
            reject(new Error(`Local index request timed out (${method})`))
          }, timeoutMs)
          timer.unref?.()
          pendingLocalIndex.set(reqId, { resolve, reject, timer })
          NodeJS.send({ eventName: 'localIndex:req', args: [{ reqId, method, payload }] }).catch((err) => {
            clearTimeout(timer)
            pendingLocalIndex.delete(reqId)
            reject(err)
          })
        })
      })
      ipcWire.on('localIndex:buildUpdate', (_event, msg) => {
        if (this.nodeStarted && msg) NodeJS.send({ eventName: 'localIndex:buildUpdate', args: [msg] }).catch(() => {})
      })
      ipcWire.on('localIndex:buildResult', (_event, msg) => {
        if (this.nodeStarted && msg) NodeJS.send({ eventName: 'localIndex:buildResult', args: [msg] }).catch(() => {})
      })
    }

    LocalNotifications.registerActionTypes({ types: this.notifyTypes })
    if (!SUPPORTS.isTV) {
      LocalNotifications.checkPermissions().then(value => {
        if (value?.display !== 'granted') {
          LocalNotifications.requestPermissions()
            .then(res => { this.canNotify = res?.display === 'granted' })
            .catch(error => console.debug(error))
        } else this.canNotify = true
      }).catch(() => {})
    }
    LocalNotifications.addListener('localNotificationActionPerformed', (notification) => {
      const extra = notification.notification.extra || {}
      const buttons = Array.isArray(extra.buttons) ? extra.buttons : []
      let url = ''
      if (notification.actionId === 'tap') {
        url = extra.launch || buttons[0]?.activation || ''
      } else if (['watch_anime', 'update_now'].includes(notification.actionId)) {
        url = buttons[0]?.activation || extra.launch || ''
      } else {
        url = buttons[buttons.length - 1]?.activation || extra.launch || ''
      }
      if (url) {
        loadingClient.promise.then(() => {
          // Route all internal shiro:// notification actions directly through Protocol (never navigate WebView to custom scheme or open external web links on TV).
          if (/^shiro:\/\//i.test(url)) this.protocol.handleProtocol(url, true)
          else if (!SUPPORTS.isTV && /^https?:\/\//i.test(url)) Browser.open({ url }).catch(() => {})
        }).catch(() => {})
      }
    })
    ipcWire.on('common:notify', (event, opts) => {
      if (!this.canNotify || SUPPORTS.isTV) return
      LocalNotifications.schedule({
        notifications: [{
          smallIcon: 'ic_filled',
          largeIcon: opts.icon || opts.iconXL,
          sound: 'ic_notification.wav',
          iconColor: '#2F4F4F',
          id: nextNotificationId(),
          title: opts.title,
          body: opts.message,
          actionTypeId: opts.button?.length > 1 ? opts.button[0].text?.includes('Start') ? 'start_watching' : (opts.button[0].text?.includes('Continue') ? 'continue_watching' : (opts.button[0].text?.includes('Update') ? 'update_app' : 'watch_now')) : (opts.button?.length ? 'view_anime' : undefined),
          attachments: [{ id: 'my_preview', url: opts.heroImg || opts.iconXL || opts.icon }],
          extra: { buttons: opts.button, launch: opts.activation?.launch || '' },
          isExactNotification: false
        }]
      })
    })

    ipcWire.on('common:quitAndInstall', () => {
      if (this.updater.updateAvailable) this.updater.install(true)
      else if (!this.updater.hasUpdate) ipcWire.emit('common:onUpdateAborted') // the window waits for an answer
    })
  }
}