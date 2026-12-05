import { Filesystem } from '@capacitor/filesystem'
import { Browser } from '@capacitor/browser'
import { loadingClient } from './util.js'
import { ipcWire } from './ipc.js'
import { App as Capacitor } from '@capacitor/app'

export default class Protocol {
  // schema: shiru://key/value
  protocolMap = {
    alauth: token => this.sendToken(token),
    malauth: token => this.sendMalToken(token),
    anime: id => ipcWire.send('common:onRequestModal', 'anime_details', { id }),
    malanime: id => ipcWire.send('common:onRequestModal', 'anime_details', { id, isMal: true }),
    torrent: (magnet, outside) => this.add(magnet, false, outside),
    search: id => this.play(id),
    syncplay: link => ipcWire.send('common:onLobbyInvite', { syncplay: true, query: link }),
    w2g: (link, outside) => ipcWire.send('common:onLobbyInvite', link, !outside), // the online lobby's invite (upstream's); the last value says the viewer pasted it in the app: any other invite asks before it joins (common/modules/lobbyAsks.js)
    player: () => ipcWire.send('common:onRequestPage', 'player'),
    schedule: () => ipcWire.send('common:onRequestPage', 'schedule'),
    donate: () => Browser.open({ url: 'https://github.com/sponsors/RockinChaos/' }),
    // No `update` link: a link (any web page can carry one) must not start an update. Updating is started from the app's own update
    // window only (security audit 2026-11-11, second pass, row 22).
    changelog: () => Browser.open({ url: 'https://github.com/4Lajf/Shiru/releases/latest' })
  }

  protocolRx = /shiru:\/\/([a-z0-9]+)\/(.*)/i

  constructor() {
    Capacitor.getLaunchUrl().then(res => {
      if (location.hash !== '#skipAlLogin') {
        location.hash = '#skipAlLogin'
        if (res) this.handleProtocol(res.url)
      } else location.hash = ''
    })
    Capacitor.addListener('appUrlOpen', async ({ url }) => {
      await loadingClient.promise
      // A link that merely ends in .torrent (shiru://torrent/https://.../x.torrent) is a link, not a file to read (common/modules/ownLinks.js).
      if ((!/^(magnet|shiru|https?):/i.test(url) && url.endsWith('.torrent')) || url.startsWith('content://') || url.startsWith('file://')) this.handleTorrentFile(url)
      else this.handleProtocol(url)
    })
    ipcWire.on('common:handleProtocol', (event, data) => this.handleProtocol(data, true))
  }

  /**
   * Handles opening a `.torrent` file and sends it as `Base64`
   *
   * Note: We pass the raw base64 string instead of converting to Uint8Array as it gets corrupted
   * when crossing the Capacitor bridge from the webview to the Node.js background process.
   *
   * @param {string} fileUri - The URI to the .torrent file (supports file:// and content:// schemes)
   */
  async handleTorrentFile(fileUri) {
    let path = fileUri
    if (path.startsWith('file://')) path = path.replace('file://', '')
    const file = await Filesystem.readFile({ path })
    this.add(file.data, true)
  }

  /**
   * @param {string} line
   */
  sendToken(line) {
    let token = line.split('access_token=')[1].split('&token_type')[0]
    if (token) {
      if (token.endsWith('/')) token = token.slice(0, -1)
      ipcWire.send('common:onProviderToken', 'anilist', { token })
    }
  }

  /**
   * @param {string} line
   */
  sendMalToken(line) {
    let code = line.split('code=')[1].split('&state')[0]
    let state = line.split('&state=')[1]
    if (code && state) {
      if (code.endsWith('/')) code = code.slice(0, -1)
      if (state.endsWith('/')) state = state.slice(0, -1)
      if (state.includes('%')) state = decodeURIComponent(state)
      ipcWire.send('common:onProviderToken', 'myanimelist', { code, state })
    }
  }

  /**
   * @param {string} id - The media id.
   */
  play(id) {
    ipcWire.send('common:onRequestPlay', { id })
  }

  /**
   * @param {string} magnet - The magnet link.
   * @param {boolean} base64 - If the data needs to be converted from `Base64` to `Uint8Array`
   */
  add(magnet, base64 = false, outside = false) { // outside: a link opened outside the app; the app asks first (common/modules/linkDownload.js)
    ipcWire.send('torrent:onRequest', { magnet, base64, ...(outside ? { outside: true } : {}) })
  }

  /**
   * @param {string} text
   */
  handleProtocol(text, fromApp = false) {
    // Handle magnet links
    if (text.startsWith('magnet:')) {
      this.add(text, false, !fromApp)
      return
    }
    // Handle QR/clipboard pairing links (`shiru://pair?url=...&code=123456`)
    if (/^shiru:\/\/pair\b/i.test(String(text || '').trim())) {
      import('@/modules/remoteServer/client.js')
        .then(({ handlePairingLink }) => handlePairingLink(String(text).trim()))
        .catch(() => {})
      return
    }
    // Handle Android TV Voice Search (`shiru://voice-search?q=...`)
    if (/^shiru:\/\/voice-search\b/i.test(String(text || '').trim())) {
      try {
        const u = new URL(String(text).trim())
        const q = (u.searchParams.get('q') || '').trim()
        if (q) {
          Promise.all([
            import('@/routes/search/SearchPage.svelte'),
            import('@/modules/navigation.js')
          ]).then(([{ search }, { page }]) => {
            if (search && typeof search.update === 'function') search.update((s) => ({ ...(s || {}), search: q }))
            page.navigateTo(page.SEARCH)
          }).catch(() => {})
        }
      } catch {}
      return
    }
    // Handle Android TV Watch Next deep links (`shiru://anime/154587?episode=3`)
    if (/^shiru:\/\/anime\/\d+/i.test(String(text || '').trim())) {
      try {
        const u = new URL(String(text).trim())
        const id = Number(u.pathname.replace(/^\/+/, '').split('/')[0])
        if (Number.isSafeInteger(id) && id > 0) {
          ipcWire.send('common:onRequestModal', 'anime_details', { id: String(id) })
          return
        }
      } catch {}
    }

    // Handle shiru:// scheme
    const match = text.match(this.protocolRx)
    if (match) this.protocolMap[match[1]]?.(match[2], !fromApp)
  }
}