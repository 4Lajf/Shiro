/* globals AndroidFullScreen, PictureInPicture */
import { LocalNotifications } from '@capacitor/local-notifications'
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
import { SUPPORTS } from './support.js'

export default class App {
  protocol = new Protocol()
  updater = new Updater('4Lajf', 'Shiru')
  debug = new Debug()
  dialog = new Dialog(this.debug)

  ready = NodeJS.whenReady()

  canNotify = false
  NOTIFICATION_FG_ID = 9001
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
      await this.ready
      NodeJS.send({ eventName: 'port-init', args: [] })
      let stethoscope = true
      return new Promise(resolve => {
        hbListenerHandle = NodeJS.addListener('webtorrent-heartbeat', () => {
          if (stethoscope) {
            stethoscope = false
            NodeJS.send({ eventName: 'main-heartbeat', args: [settings] })
            reqListenerHandle = NodeJS.addListener('torrentRequest', () => {
              NodeJS.send({ eventName: 'torrentPort', args: [] })
              resolve(port)
            })
            loadingClient.resolve()
          }
        })
      })
    })
    ipcWire.on('torrent:reload', () => NodeJS.send({ eventName: 'torrent:reload', args: [] }))

    LocalNotifications.registerActionTypes({ types: this.notifyTypes })
    LocalNotifications.checkPermissions().then(value => {
      if (value?.display !== 'granted') {
        LocalNotifications.requestPermissions()
          .then(res => { this.canNotify = res?.display === 'granted' })
          .catch(error => console.debug(error))
      } else this.canNotify = true
    }).catch(() => {})
    LocalNotifications.addListener('localNotificationActionPerformed', (notification) => {
      const url = ['watch_anime', 'update_now'].includes(notification.actionId) ? notification.notification.extra?.buttons?.[0]?.activation : notification.notification.extra?.buttons?.[notification.notification.extra?.buttons?.length - 1]?.activation
      if (url) {
        loadingClient.promise.then(() => {
          // Route all internal shiru:// notification actions directly through Protocol (never navigate WebView to custom scheme or open external web links on TV).
          if (/^shiru:\/\//i.test(url)) this.protocol.handleProtocol(url, true)
          else if (!SUPPORTS.isTV && /^https?:\/\//i.test(url)) window.location.href = url
        }).catch(() => {})
      }
    })
    ipcWire.on('common:notify', (event, opts) => {
      if (!this.canNotify) return
      LocalNotifications.schedule({
        notifications: [{
          smallIcon: 'ic_filled',
          largeIcon: opts.icon || opts.iconXL,
          sound: 'ic_notification.wav',
          iconColor: '#2F4F4F',
          id: this.NOTIFICATION_FG_ID++,
          title: opts.title,
          body: opts.message,
          actionTypeId: opts.button?.length > 1 ? opts.button[0].text?.includes('Start') ? 'start_watching' : (opts.button[0].text?.includes('Continue') ? 'continue_watching' : (opts.button[0].text?.includes('Update') ? 'update_app' : 'watch_now')) : (opts.button?.length ? 'view_anime' : undefined),
          attachments: [{ id: 'my_preview', url: opts.heroImg || opts.iconXL || opts.icon }],
          extra: { buttons: opts.button },
          isExactNotification: false
        }]
      })
    })

    ipcWire.on('common:quitAndInstall', () => {
      if (this.updater.updateAvailable) this.updater.install(true)
    })
  }
}