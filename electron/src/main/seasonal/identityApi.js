import { ipcMain } from 'electron'
import http from 'node:http'
import Debug from 'debug'
import { handleHttp } from './identityHttp.js'
const debug = Debug('ui:seasonal:identity')

/** One request's longest wait for the renderer's answer (an AniList lookup, ani.zip, the judgement). */
const ANSWER_TIMEOUT_MS = 60_000
/** The HTTP endpoint's port when the setting names none. */
export const DEFAULT_IDENTITY_API_PORT = 41595

/**
 * The identity service in the main process. The judgement itself runs in the main window's renderer, where the matcher lives
 * (common/modules/seasonal/grab/identityService.js); this forwards a request there and returns its answer.
 *
 * - IPC: `identity:identify` (any window, `ipcRenderer.invoke('identity:identify', request)`).
 * - HTTP: `POST /identity` (JSON request) and `GET /identity?idKind=&id=&episode=&title=`, on 127.0.0.1 only, and only while
 *   the Seasonal setting `identityApi.enabled` is on (off by default). It follows the settings the renderer syncs
 *   (`seasonal:settingsUpdated`): turned on it listens, turned off it closes.
 *
 * Request: `{ idKind: 'anilist' | 'mal' | 'anidb', id, episode, title, files?: [{ path, length }], infoHash?, pubDate? }`.
 * Answer: `{ version, verdict: 'match' | 'refused' | 'unproven' | 'error', reason, evidence }`.
 *
 * @param {import('../app.js').default} appCtx
 */
export function registerIdentityApi (appCtx) {
  let nextId = 0
  /** @type {Map<number, { resolve: (value: any) => void, timer: NodeJS.Timeout }>} */
  const pending = new Map()

  ipcMain.on('identity:answer', (_e, id, answer) => {
    const waiting = pending.get(Number(id))
    if (!waiting) return
    pending.delete(Number(id))
    clearTimeout(waiting.timer)
    waiting.resolve(answer)
  })

  /** @param {any} request */
  const ask = (request) => new Promise((resolve) => {
    const contents = appCtx?.mainWindow?.webContents
    if (!contents || contents.isDestroyed?.()) return resolve({ verdict: 'error', error: 'the app window is not open' })
    const id = ++nextId
    const timer = setTimeout(() => {
      pending.delete(id)
      resolve({ verdict: 'error', error: 'timed out waiting for the matcher' })
    }, ANSWER_TIMEOUT_MS)
    pending.set(id, { resolve, timer })
    try {
      contents.send('identity:request', id, request)
    } catch (error) {
      pending.delete(id)
      clearTimeout(timer)
      resolve({ verdict: 'error', error: String(error?.message || error) })
    }
  })

  ipcMain.handle('identity:identify', (_e, request) => ask(request))

  /** @type {http.Server | null} */
  let server = null
  let serverPort = 0

  const close = () => {
    if (!server) return
    server.close()
    debug('identity HTTP endpoint closed')
    server = null
    serverPort = 0
  }

  /** @param {{ enabled?: boolean, port?: number } | null | undefined} setting */
  const apply = (setting) => {
    const port = Number(setting?.port) > 0 && Number(setting.port) < 65536 ? Number(setting.port) : DEFAULT_IDENTITY_API_PORT
    if (!setting?.enabled) return close()
    if (server && serverPort === port) return
    close()
    server = http.createServer((req, res) => handleHttp(req, res, ask))
    server.on('error', (error) => {
      debug('identity HTTP endpoint failed', error)
      server = null
      serverPort = 0
    })
    server.listen(port, '127.0.0.1', () => debug(`identity HTTP endpoint on 127.0.0.1:${port}`))
    serverPort = port
  }

  ipcMain.on('seasonal:settingsUpdated', (_e, settings) => apply(settings?.identityApi))
  return { apply, close, ask }
}
