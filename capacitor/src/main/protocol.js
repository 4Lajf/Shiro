import { Filesystem } from '@capacitor/filesystem'
import { Browser } from '@capacitor/browser'
import { loadingClient } from './util.js'
import { SUPPORTS } from './support.js'
import { ipcWire } from './ipc.js'
import { App as Capacitor } from '@capacitor/app'

export default class Protocol {
  // schema: shiru://key/value
  protocolMap = {
    alauth: token => this.sendToken(token),
    malauth: token => this.sendMalToken(token),
    anime: id => ipcWire.send('common:onRequestModal', 'anime_details', { id }),
    // Bare `shiru://show/` simply focuses the running app (matching Electron, used by Update Now notification);
    // only open anime details when an explicit numeric id is provided.
    show: id => {
      const clean = String(id || '').replace(/^\/+|\/+$/g, '').trim()
      if (/^\d+$/.test(clean)) ipcWire.send('common:onRequestModal', 'anime_details', { id: clean })
    },
    malanime: id => ipcWire.send('common:onRequestModal', 'anime_details', { id, isMal: true }),
    torrent: (magnet, outside) => this.add(magnet, false, outside),
    search: id => this.play(id),
    syncplay: (link, outside) => ipcWire.send('common:onLobbyInvite', { syncplay: true, query: link }, !outside),
    w2g: (link, outside) => ipcWire.send('common:onLobbyInvite', link, !outside), // the online lobby's invite (upstream's); the last value says the viewer pasted it in the app: any other invite asks before it joins (common/modules/lobbyAsks.js)
    home: () => ipcWire.send('common:onRequestPage', 'home'),
    player: () => ipcWire.send('common:onRequestPage', 'player'),
    schedule: () => ipcWire.send('common:onRequestPage', 'schedule'),
    donate: () => { if (!SUPPORTS.isTV) Browser.open({ url: 'https://github.com/sponsors/RockinChaos/' }) },
    // No `update` link: a link (any web page can carry one) must not start an update. Updating is started from the app's own update
    // window only (security audit 2026-11-11, second pass, row 22).
    changelog: () => { if (!SUPPORTS.isTV) Browser.open({ url: 'https://github.com/4Lajf/Shiru/releases/latest' }) }
  }

  protocolRx = /^shiru:\/\/([a-z0-9]+)(?:\/(.*)|([?#].*))$/i

  windowReadyPromise = new Promise((resolve) => {
    if (typeof ipcWire.once === 'function') ipcWire.once('common:windowReady', resolve)
    else if (typeof ipcWire.on === 'function') {
      const done = () => {
        ipcWire.off?.('common:windowReady', done)
        resolve()
      }
      ipcWire.on('common:windowReady', done)
    } else resolve()
  })

  async dispatchIncomingUrl (url) {
    if (!url || typeof url !== 'string') return
    await Promise.all([loadingClient.promise, this.windowReadyPromise])
    // A link that merely ends in .torrent (shiru://torrent/https://.../x.torrent) is a link, not a file to read (common/modules/ownLinks.js).
    if ((!/^(magnet|shiru|https?):/i.test(url) && url.endsWith('.torrent')) || url.startsWith('content://') || url.startsWith('file://')) {
      await this.handleTorrentFile(url).catch(() => {})
    } else {
      this.handleProtocol(url)
    }
  }

  constructor() {
    Capacitor.getLaunchUrl().then(res => {
      if (location.hash !== '#skipAlLogin') {
        location.hash = '#skipAlLogin'
        if (res?.url) this.dispatchIncomingUrl(res.url).catch(() => {})
      } else location.hash = ''
    }).catch(() => {})
    Capacitor.addListener('appUrlOpen', ({ url }) => {
      this.dispatchIncomingUrl(url).catch(() => {})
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
    const MAX_TORRENT_BYTES = 25 * 1024 * 1024
    let path = String(fileUri || '').trim()
    if (!path) return
    const lower = path.toLowerCase()
    if (lower.startsWith('content://')) {
      try {
        const u = new URL(path)
        const host = (u.hostname || '').toLowerCase()
        if (host === 'watch.shiru' || host.startsWith('watch.shiru.')) return
      } catch {
        return
      }
    } else if (lower.startsWith('file://')) {
      try {
        path = decodeURIComponent(path.slice('file://'.length))
      } catch {
        return
      }
      const parts = path.replace(/\\/g, '/').split('/')
      const resolved = []
      for (const seg of parts) {
        if (!seg || seg === '.') continue
        if (seg === '..') return
        resolved.push(seg)
      }
      const norm = '/' + resolved.join('/')
      if (!resolved.length || /^\/(?:data\/(?:data|user|user_de)|proc)\//i.test(norm)) return
      path = norm
    } else {
      return
    }
    try {
      const info = await Filesystem.stat({ path })
      if (info && typeof info.size === 'number' && info.size > MAX_TORRENT_BYTES) return
    } catch {}
    const file = await Filesystem.readFile({ path })
    if (typeof file?.data === 'string' && file.data.length > Math.ceil((MAX_TORRENT_BYTES * 4) / 3) + 16) return
    // Always treat external .torrent intents as outside so the user confirms before adding.
    this.add(file.data, true, true)
  }

  /**
   * @param {string} line
   */
  sendToken(line) {
    if (typeof line !== 'string') return
    const stripped = line.replace(/^[#?]+/, '')
    const params = new URLSearchParams(stripped)
    let token = params.get('access_token') || line.split('access_token=')[1]?.split('&')[0]
    if (token) {
      if (token.endsWith('/')) token = token.slice(0, -1)
      ipcWire.send('common:onProviderToken', 'anilist', { token })
    }
  }

  /**
   * @param {string} line
   */
  sendMalToken(line) {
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
    if (typeof text !== 'string' || !text) return
    // Handle magnet links
    if (/^magnet:/i.test(text)) {
      this.add(text, false, !fromApp)
      return
    }
    // Handle QR/clipboard pairing links (`shiru://pair?url=...&code=123456`)
    if (/^shiru:\/\/pair\b/i.test(String(text || '').trim())) {
      import('@/modules/remoteServer/client.js')
        .then(({ handlePairingLink }) => handlePairingLink(String(text).trim(), { fromApp }))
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
            import('@/modules/sections.js'),
            import('@/modules/navigation.js')
          ]).then(([{ search, key }, { page }]) => {
            if (search && typeof search.update === 'function') search.update((s) => ({ ...(s || {}), search: q }))
            if (key && typeof key.set === 'function') key.set({})
            page.navigateTo(page.SEARCH)
          }).catch(() => {})
        }
      } catch {}
      return
    }
    // Handle Android launcher app-icon shortcuts (`shiru://shortcut/schedule|search|library`)
    if (/^shiru:\/\/shortcut\//i.test(String(text || '').trim())) {
      const action = String(text).trim().replace(/^shiru:\/\/shortcut\//i, '').split(/[/?#]/)[0].toLowerCase()
      if (action === 'schedule') ipcWire.send('common:onRequestPage', 'schedule')
      else if (action === 'search') ipcWire.send('common:onRequestPage', 'search')
      else if (action === 'library') ipcWire.send('common:onRequestPage', 'torrent_manager')
      else ipcWire.send('common:onRequestPage', 'home')
      return
    }
    // Handle Android TV Home deep links (`shiru://home`)
    if (/^shiru:\/\/home(?:\/|\?|$)/i.test(String(text || '').trim())) {
      ipcWire.send('common:onRequestPage', 'home')
      return
    }
    // Handle Android TV Watch Next deep links (`shiru://anime/154587?episode=3`)
    if (/^shiru:\/\/anime\/\d+/i.test(String(text || '').trim())) {
      try {
        const u = new URL(String(text).trim())
        const id = Number(u.pathname.replace(/^\/+/, '').split('/')[0])
        if (Number.isSafeInteger(id) && id > 0) {
          const epParam = u.searchParams.get('episode')
          const epNum = epParam != null && epParam !== '' ? Number(epParam) : null
          if (Number.isFinite(epNum) && epNum >= 0) {
            ipcWire.send('common:onRequestPlay', { id: String(id), episode: epNum })
          } else {
            ipcWire.send('common:onRequestModal', 'anime_details', { id: String(id) })
          }
          return
        }
      } catch {}
    }

    // Handle shiru:// scheme
    const match = text.match(this.protocolRx)
    if (match) {
      const key = match[1].toLowerCase()
      if (Object.hasOwn(this.protocolMap, key)) {
        try {
          this.protocolMap[key]?.(match[2] ?? match[3] ?? '', !fromApp)
        } catch {}
      }
    }
  }
}