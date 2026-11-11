import { app, net, protocol, shell, ipcMain } from 'electron'
import { readFile } from 'fs/promises'
import { development } from './util.js'
import path from 'path'
import { ownLinks, isLocalTorrentFile } from './ownLinks.js'

if (process.defaultApp) {
  if (process.argv.length >= 2) {
    app.setAsDefaultProtocolClient('shiru', process.execPath, [path.resolve(process.argv[1])])
    app.setAsDefaultProtocolClient('magnet', process.execPath, [path.resolve(process.argv[1])])
  }
} else {
  app.setAsDefaultProtocolClient('shiru')
  app.setAsDefaultProtocolClient('magnet')
}

export default class Protocol {
  // schema: shiru://key/value
  protocolMap = {
    alauth: token => this.sendToken(token),
    malauth: token => this.sendMalToken(token),
    anime: id => this.window.webContents.send('common:onRequestModal', 'anime_details', { id }),
    malanime: id => this.window.webContents.send('common:onRequestModal', 'anime_details', { id, isMal: true}),
    torrent: (magnet, outside) => this.add(magnet, outside),
    notified: pass => this.openNotified(pass), // the app's own notification button (ownLinks.js): its download, not an outside link
    search: id => this.play(id),
    syncplay: link => this.window.webContents.send('common:onLobbyInvite', { syncplay: true, query: link }),
    w2g: (link, outside) => this.window.webContents.send('common:onLobbyInvite', link, !outside), // the online lobby's invite (upstream's); the last value says the viewer pasted it in the app: any other invite asks before it joins (common/modules/lobbyAsks.js)
    schedule: () => this.window.webContents.send('common:onRequestPage', 'schedule'),
    donate: () => shell.openExternal('https://github.com/sponsors/RockinChaos/'),
    // No `update` link: a link (any web page can carry one) must not make the app quit and install an update. Installing is started
    // from the app's own update window only (security audit 2026-11-11, second pass, row 22).
    changelog: () => shell.openExternal('https://github.com/RockinChaos/Shiru/releases/latest'),
    show: () => ipcMain.emit('electron:showAndFocus')
  }

  protocolRx = /shiru:\/\/([a-z0-9]+)\/(.*)/i

  /**
   * @param {import('electron').BrowserWindow} window
   */
  constructor (window) {
    this.window = window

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

    // Handle locally loaded extensions (test extensions)
    protocol.handle('extension', (request) => {
      // Extract path after 'extension://'
      let filePath = request.url.replace('extension://', '')
      // Fix drive paths
      if (/^[A-Z]\//i.test(filePath)) filePath = filePath.charAt(0) + ':' + filePath.slice(1)
      else if (!/^[A-Za-z]:/.test(filePath)) filePath = '/' + filePath
      return net.fetch('file://' + filePath)
    })

    if (process.argv.length >= 2 && !process.defaultApp) {
      ipcMain.on('webtorrent-heartbeat', () => {
        for (const line of process.argv) {
          this.handleProtocol(line)
        }
      })
    }

    app.on('second-instance', (event, commandLine) => {
      // Someone tried to run a second instance, we should focus our window.
      ipcMain.emit('electron:showAndFocus')
      // There's probably a better way to do this instead of a for loop and split[1][0]
      // but for now it works as a way to fix multiple OS's commandLine differences
      for (const line of commandLine) {
        if (isLocalTorrentFile(line)) this.handleTorrentFile(line) // a file on this computer; an address ending in .torrent is a link (ownLinks.js)
        else this.handleProtocol(line)
      }
    })

    // A decent hack to allow time for the webtorrent to startup before processing any potential arguments.
    ipcMain.once('webtorrent-heartbeat', () => {
      if (!this.window) return
      for (const arg of process.argv) {
        if (isLocalTorrentFile(arg)) this.handleTorrentFile(arg)
      }
    })

    ipcMain.on('common:handleProtocol', (event, text) => this.handleProtocol(text, true))
  }

  /**
   * Handles opening a `.torrent` file and sends it as a `Uint8Array`
   * @param {string} filePath - The path to the .torrent file
   */
  async handleTorrentFile(filePath) {
    this.add(new Uint8Array(await readFile(filePath)))
  }

  /**
   * @param {string} line
   */
  sendToken (line) {
    let token = line.split('access_token=')[1].split('&token_type')[0]
    if (token) {
      if (token.endsWith('/')) token = token.slice(0, -1)
      this.window.webContents.send('common:onProviderToken', 'anilist', { token })
    }
  }

  /**
   * @param {string} line
   */
  sendMalToken (line) {
    let code = line.split('code=')[1].split('&state')[0]
    let state = line.split('&state=')[1]
    if (code && state) {
      if (code.endsWith('/')) code = code.slice(0, -1)
      if (state.endsWith('/')) state = state.slice(0, -1)
      if (state.includes('%')) state = decodeURIComponent(state)
      this.window.webContents.send('common:onProviderToken', 'myanimelist', { code, state })
    } 
  }

  /**
   * @param {string} id - The media id.
   */
  play(id) {
    this.window.webContents.send('common:onRequestPlay', { id })
  }

  /**
   * @param {string} magnet - The magnet link.
   */
  add(magnet, outside = false, own = null) { // outside: a link opened outside the app; the app asks first. own: the fingerprint the app's own notification button was shown for (common/modules/linkDownload.js)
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
    // Handle magnet links
    if (!text) return
    if (text.startsWith("magnet:")) {
      this.add(text, !fromApp)
      return
    }

    // Handle shiru:// scheme
    const match = text.match(this.protocolRx)
    if (match) this.protocolMap[match[1]]?.(match[2], !fromApp)
    return match
  }
}
