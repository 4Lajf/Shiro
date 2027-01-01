import { Client, CUSTOM_RPC_ERROR_CODE } from '@xhayper/discord-rpc'
import { ipcMain } from 'electron'
import { debounce } from '@/modules/util.js'
import log from 'electron-log'

/**
 * Logs errors from Discord RPC requests, ignoring expected disconnect-related rejections.
 *
 * @param {Error & { code?: number }} error
 */
const logError = (error) => {
  if (error?.code !== CUSTOM_RPC_ERROR_CODE.CONNECTION_ENDED && error?.code !== CUSTOM_RPC_ERROR_CODE.CONNECTION_TIMEOUT) {
    log.error('Discord RPC request failed:', error)
  }
}

export default class Discord {
  defaultStatus = {
    activity: {
      timestamps: { start: Date.now() },
      details: 'Watching anime',
      state: 'Watching an episode',
      assets: {
        large_image: 'icon',
        large_text: 'https://github.com/4Lajf/Shiro',
        small_image: 'sail',
        small_text: 'Watching anime on Shiro'
      },
      buttons: [
        {
          label: 'Download Shiro',
          url: 'https://github.com/4Lajf/Shiro/releases/latest'
        }
      ],
      instance: true,
      type: 3
    }
  }

  discord = new Client({ transport: { type: 'ipc' }, clientId: '1587608412622164053' })

  /** @type {string} */
  enableRPC = 'disabled'
  /** @type {Discord['defaultStatus'] | undefined} */
  cachedPresence
  /** The page took the activity away (the window is hidden): nothing is shown until it gives a new one. */
  cleared = false

  /** @param {import('electron').BrowserWindow} window */
  constructor (window) {
    ipcMain.on('electron:setPresence', (event, data) => {
      this.cleared = false
      this.cachedPresence = data
      this.debouncedDiscordRPC(this.enableRPC === 'full' ? this.cachedPresence : undefined, this.enableRPC === 'disabled')
    })

    ipcMain.on('electron:setDiscordRPC', (event, data) => {
      if (this.enableRPC !== data) {
        this.enableRPC = data
        if (data !== 'disabled') {
          if (!this.discord?.user) this.loginRPC()
          else if (!this.cleared) this.debouncedDiscordRPC(this.enableRPC === 'full' ? this.cachedPresence : undefined)
        } else if (this.discord?.user) {
          this.debouncedDiscordRPC(undefined, true)
        }
      }
    })

    ipcMain.on('electron:clearPresence', () => {
      this.cleared = true
      this.cachedPresence = undefined
      this.debouncedDiscordRPC(undefined, true)
    })

    this.discord.on('ready', async () => {
      if (!this.cleared) this.setDiscordRPC(this.enableRPC === 'full' ? this.cachedPresence : undefined)
      this.discord.subscribe('ACTIVITY_JOIN_REQUEST').catch(logError)
      this.discord.subscribe('ACTIVITY_JOIN').catch(logError)
      this.discord.subscribe('ACTIVITY_SPECTATE').catch(logError)
    })

    this.discord.on('disconnected', () => { if (this.enableRPC !== 'disabled') this.loginRPC() })

    this.discord.on('ACTIVITY_JOIN', ({ secret }) => window.webContents.send('common:onLobbyInvite', secret))
    this.debouncedDiscordRPC = debounce((status, clearActivity) => this.setDiscordRPC(status, clearActivity), 4_500)
  }

  loginRetryTimer = null

  loginRPC () {
    if (this.enableRPC === 'disabled' || this.discord?.isConnected) return
    clearTimeout(this.loginRetryTimer)
    this.discord.login().catch(() => {
      if (this.enableRPC === 'disabled') return
      this.loginRetryTimer = setTimeout(() => {
        this.loginRetryTimer = null
        this.loginRPC()
      }, 5_000)
      this.loginRetryTimer.unref?.()
    })
  }

  setDiscordRPC (data = this.defaultStatus, clearActivity = false) {
    if (clearActivity) {
      if (this.discord?.user) this.discord.user.clearActivity(process.pid).catch(logError)
    } else if (this.discord.user && data && this.enableRPC !== 'disabled') {
      data.pid = process.pid
      this.discord.request('SET_ACTIVITY', data).catch(logError)
    }
  }
}