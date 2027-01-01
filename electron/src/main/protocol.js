import { app, net, protocol, shell, ipcMain } from 'electron'
import { readFile, stat } from 'fs/promises'
import { pathToFileURL } from 'url'
import { development } from './util.js'
import { emulateMode } from './userDataInit.js'
import path from 'path'
import { ownLinks, isLocalTorrentFile } from './ownLinks.js'
import * as libraryFs from './libraryFs.js'

const MAX_TORRENT_FILE_BYTES = 25 * 1024 * 1024

function registerDefaultProtocols () {
  // Never overwrite the OS shiro:// / magnet: handler from an isolated --user-data-dir / emulation / dev profile run
  if (
    process.argv.some((arg) => typeof arg === 'string' && arg.startsWith('--user-data-dir='))
    || emulateMode
    || (development && (process.env.SHIRO_USER_DATA_DIR || '').trim())
  ) return
  if (process.defaultApp) {
    if (process.argv.length >= 2) {
      app.setAsDefaultProtocolClient('shiro', process.execPath, [path.resolve(process.argv[1])])
      app.setAsDefaultProtocolClient('magnet', process.execPath, [path.resolve(process.argv[1])])
    }
  } else {
    app.setAsDefaultProtocolClient('shiro')
    app.setAsDefaultProtocolClient('magnet')
  }
}

export default class Protocol {
  // schema: shiro://key/value
  protocolMap = {
    alauth: token => this.sendToken(token),
    malauth: token => this.sendMalToken(token),
    anime: raw => {
      const text = String(raw || '').trim()
      const [pathPart, queryPart] = text.split('?')
      const id = pathPart.replace(/^\/+|\/+$/g, '').split('/')[0]
      if (!id) return
      if (queryPart) {
        const params = new URLSearchParams(queryPart)
        const epParam = params.get('episode')
        const epNum = epParam != null && epParam !== '' ? Number(epParam) : null
        if (Number.isFinite(epNum) && epNum >= 0) {
          this.window?.webContents?.send('common:onRequestPlay', { id, episode: epNum, ...(params.get('saved') === '1' ? { saved: true } : {}) }) // saved: the app's own copy is played (seasonal/grab/savedEpisode.js)
          return
        }
      }
      this.window?.webContents?.send('common:onRequestModal', 'anime_details', { id })
    },
    malanime: id => this.window.webContents.send('common:onRequestModal', 'anime_details', { id, isMal: true}),
    torrent: (magnet, outside) => this.add(magnet, outside),
    notified: pass => this.openNotified(pass), // the app's own notification button (ownLinks.js): its download, not an outside link
    search: raw => this.search(raw),
    pair: (raw, outside) => {
      const suffix = String(raw || '').trim()
      if (!suffix) return
      const fullUri = suffix.startsWith('?') || suffix.startsWith('/') ? `shiro://pair${suffix}` : `shiro://pair/${suffix}`
      ipcMain.emit('electron:showAndFocus')
      this.window?.webContents?.send('common:onPairingLink', fullUri, !outside)
    },
    syncplay: (link, outside) => this.window.webContents.send('common:onLobbyInvite', { syncplay: true, query: link }, !outside),
    w2g: (link, outside) => this.window.webContents.send('common:onLobbyInvite', link, !outside), // the online lobby's invite (upstream's); the last value says the viewer pasted it in the app: any other invite asks before it joins (common/modules/lobbyAsks.js)
    home: () => this.window.webContents.send('common:onRequestPage', 'home'),
    schedule: () => this.window.webContents.send('common:onRequestPage', 'schedule'),
    donate: () => shell.openExternal('https://github.com/sponsors/RockinChaos/'),
    // No `update` link: a link (any web page can carry one) must not make the app quit and install an update. Installing is started
    // from the app's own update window only (security audit 2026-11-11, second pass, row 22).
    changelog: () => shell.openExternal('https://github.com/4Lajf/Shiro/releases/latest'),
    show: () => ipcMain.emit('electron:showAndFocus')
  }

  protocolRx = /^shiro:\/\/([a-z0-9]+)(?:\/(.*)|([?#].*))?$/i

  /**
   * @param {import('electron').BrowserWindow} window
   */
  constructor (window) {
    this.window = window
    registerDefaultProtocols()

    app.on('open-url', (event, url) => {
      event.preventDefault()
      this.handleProtocol(url)
    })

    // Ensure .torrent files open properly on (certain versions) of macOS
    app.on('open-file', (event, path) => {
      event.preventDefault()
      if (this.window) this.handleTorrentFile(path)
      else ipcMain.once('webtorrent-heartbeat', () => this.handleTorrentFile(path))
    })

    // Handle locally loaded extensions (restricted to allowlisted folders and .js/.mjs/.json files)
    protocol.handle('extension', async (request) => {
      try {
        let filePath = request.url.replace(/^extension:\/\//i, '').split(/[?#]/)[0]
        try { filePath = decodeURIComponent(filePath) } catch {}
        // Fix drive paths (e.g. `C/dir/ext.js` -> `C:/dir/ext.js`)
        if (/^[A-Z]\//i.test(filePath)) filePath = filePath.charAt(0) + ':' + filePath.slice(1)
        else if (!/^[A-Za-z]:/.test(filePath)) filePath = '/' + filePath
        const extraRoots = [path.join(app.getPath('userData'), 'extensions')]
        if (development) {
          extraRoots.push(app.getAppPath(), process.cwd())
        }
        const check = await libraryFs.isAllowedExtensionPathReal(filePath, extraRoots)
        if (check.notFound) return new Response('Not Found', { status: 404 })
        if (!check.allowed || !check.realPath) return new Response('Forbidden', { status: 403 })
        return net.fetch(pathToFileURL(check.realPath).href)
      } catch {
        return new Response('Forbidden', { status: 403 })
      }
    })

    if (process.argv.length >= 2 && !process.defaultApp) {
      const dispatchStartupArgs = () => {
        if (!this.window || this.window.isDestroyed?.()) return
        for (const line of process.argv) {
          this.handleProtocol(line)
        }
      }
      const onStartupHeartbeat = () => {
        if (!this.window || this.window.isDestroyed?.()) return
        ipcMain.removeListener('webtorrent-heartbeat', onStartupHeartbeat)
        if (this.window.webContents?.isLoading?.()) {
          this.window.webContents.once('did-finish-load', dispatchStartupArgs)
        } else {
          dispatchStartupArgs()
        }
      }
      ipcMain.on('webtorrent-heartbeat', onStartupHeartbeat)
    }

    app.on('second-instance', (event, commandLine) => {
      // Someone tried to run a second instance, we should focus our window. Not when it was asked to stay hidden (started with the
      // system, or woken for a TV or phone) while we already run.
      if (!commandLine.includes('--minimized')) ipcMain.emit('electron:showAndFocus')
      // There's probably a better way to do this instead of a for loop and split[1][0]
      // but for now it works as a way to fix multiple OS's commandLine differences
      for (const line of commandLine) {
        if (isLocalTorrentFile(line)) this.handleTorrentFile(line) // a file on this computer; an address ending in .torrent is a link (ownLinks.js)
        else this.handleProtocol(line)
      }
    })

    // A decent hack to allow time for the webtorrent to startup before processing any potential arguments.
    ipcMain.once('webtorrent-heartbeat', () => {
      const dispatchStartupTorrents = () => {
        if (!this.window || this.window.isDestroyed?.()) return
        for (const arg of process.argv) {
          if (isLocalTorrentFile(arg)) this.handleTorrentFile(arg)
        }
      }
      if (!this.window || this.window.isDestroyed?.()) return
      if (this.window.webContents?.isLoading?.()) {
        this.window.webContents.once('did-finish-load', dispatchStartupTorrents)
      } else {
        dispatchStartupTorrents()
      }
    })

    ipcMain.on('common:handleProtocol', (event, text) => {
      if (!this.window || this.window.isDestroyed?.() || event?.sender !== this.window.webContents || event?.senderFrame?.parent !== null) return
      if (typeof text !== 'string') return
      this.handleProtocol(text, true)
    })
  }

  /**
   * Handles opening a `.torrent` file and sends it as a `Uint8Array`
   * @param {string} filePath - The path to the .torrent file
   */
  async handleTorrentFile(filePath) {
    try {
      const info = await stat(filePath)
      if (!info.isFile() || info.size > MAX_TORRENT_FILE_BYTES) return
      this.add(new Uint8Array(await readFile(filePath)))
    } catch {}
  }

  /**
   * @param {string} line
   */
  sendToken (line) {
    if (typeof line !== 'string') return
    const stripped = line.replace(/^[#?]+/, '')
    const params = new URLSearchParams(stripped)
    let token = params.get('access_token') || line.split('access_token=')[1]?.split('&')[0]
    if (token) {
      if (token.endsWith('/')) token = token.slice(0, -1)
      this.window?.webContents?.send('common:onProviderToken', 'anilist', { token })
    }
  }

  /**
   * @param {string} line
   */
  sendMalToken (line) {
    if (typeof line !== 'string') return
    const stripped = line.replace(/^[#?]+/, '')
    const params = new URLSearchParams(stripped)
    let code = params.get('code') || line.split('code=')[1]?.split('&')[0]
    let state = params.get('state') || line.split('&state=')[1]?.split('&')[0]
    if (code && state) {
      if (code.endsWith('/')) code = code.slice(0, -1)
      if (state.endsWith('/')) state = state.slice(0, -1)
      if (state.includes('%')) {
        try { state = decodeURIComponent(state) } catch { return }
      }
      this.window?.webContents?.send('common:onProviderToken', 'myanimelist', { code, state })
    }
  }

  /**
   * @param {string} id - The media id.
   */
  play(id) {
    if (!this.window || this.window.isDestroyed?.()) return
    this.window.webContents.send('common:onRequestPlay', { id })
  }

  /**
   * `id?episode=5`: that episode's downloads, to choose from (a note's "Choose a download"). `id` alone: the show's next episode.
   * @param {string} raw
   */
  search (raw) {
    const [id, query] = String(raw || '').split('?')
    const episode = new URLSearchParams(query || '').get('episode')
    if (!/^\d+$/.test(episode || '')) return this.play(id)
    if (!this.window || this.window.isDestroyed?.()) return
    this.window.webContents.send('common:onRequestPlay', { id, episode: Number(episode), torrentOnly: true, choose: true })
  }

  /**
   * @param {string} magnet - The magnet link.
   */
  add(magnet, outside = false, own = null) { // outside: a link opened outside the app; the app asks first. own: the fingerprint the app's own notification button was shown for (common/modules/linkDownload.js)
    if (!this.window || this.window.isDestroyed?.()) return
    this.window.webContents.send('torrent:onRequest', { magnet, ...(outside ? { outside: true } : {}), ...(own ? { own } : {}) })
  }

  /**
   * A notification's own download button was clicked (common/modules/ownLinks.js): the link its pass stands for is added as the
   * app's own; a pass that is not held opens the show's page, or just the window.
   * @param {string} pass
   */
  openNotified (pass) {
    const { link, hash, id } = ownLinks.take(pass)
    if (link) this.add(link, false, hash)
    else if (id) this.protocolMap.anime(id)
    else ipcMain.emit('electron:showAndFocus')
  }

  /**
   * @param {string} text
   */
  handleProtocol (text, fromApp = false) {
    // Handle magnet links (RFC 3986 scheme names are case-insensitive)
    if (typeof text !== 'string' || !text) return
    if (/^magnet:/i.test(text)) {
      this.add(text, !fromApp)
      return
    }

    // Handle shiro:// scheme
    const match = text.match(this.protocolRx)
    if (match) {
      const key = match[1].toLowerCase()
      if (Object.hasOwn(this.protocolMap, key)) {
        try {
          this.protocolMap[key](match[2] ?? match[3] ?? '', !fromApp)
        } catch {}
      }
    }
    return match
  }
}
