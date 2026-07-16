import { ipcMain } from 'electron'
import { searchNyaa, fetchNyaaAnimeRss } from './nyaa.js'
import {
  loadLedger,
  getGrabs,
  getLedgerSnapshot,
  isSeenHash,
  isClaimed,
  getGrab,
  markSeen,
  upsertGrab,
  dismissGrab,
  pruneGrabsByProgress
} from './ledger.js'
import Debug from 'debug'
const debug = Debug('ui:seasonal:ipc')

/**
 * @param {import('../app.js').default} appCtx
 */
export function registerSeasonalIpc (appCtx) {
  loadLedger()

  ipcMain.handle('seasonal:getStatus', () => ({
    running: !!appCtx?.seasonal?.running,
    lastPollAt: appCtx?.seasonal?.lastPollAt || null,
    nextPollAt: appCtx?.seasonal?.nextPollAt || null,
    quiet: !!appCtx?.seasonal?.quiet,
    queueSize: getGrabs().length
  }))

  ipcMain.handle('seasonal:getQueue', () => getGrabs().slice(0, 100))

  ipcMain.handle('seasonal:getLedger', () => getLedgerSnapshot())

  ipcMain.handle('seasonal:searchNyaa', async (_e, query, opts = {}) => {
    try {
      return { ok: true, items: await searchNyaa(query, opts) }
    } catch (error) {
      debug('search failed', error)
      return { ok: false, error: error?.message || String(error), items: [] }
    }
  })

  ipcMain.handle('seasonal:fetchNyaaRss', async (_e, opts = {}) => {
    try {
      return { ok: true, items: await fetchNyaaAnimeRss(opts) }
    } catch (error) {
      debug('rss failed', error)
      return { ok: false, error: error?.message || String(error), items: [] }
    }
  })

  ipcMain.handle('seasonal:ledgerFlags', (_e, { infoHash, anilistId, episode } = {}) => {
    const grab = anilistId != null && episode != null ? getGrab(anilistId, episode) : null
    return {
      seenHash: !!(infoHash && isSeenHash(infoHash)),
      claimedEpisode: anilistId != null && episode != null ? isClaimed(anilistId, episode) : false,
      grabStatus: grab?.status || null
    }
  })

  ipcMain.handle('seasonal:markSeen', (_e, item) => {
    markSeen(item || {})
    return true
  })

  ipcMain.handle('seasonal:upsertGrab', (_e, event) => {
    upsertGrab(event || {})
    broadcastQueue(appCtx)
    return true
  })

  ipcMain.handle('seasonal:dismissGrab', (_e, { anilistId, episode } = {}) => {
    if (anilistId != null && episode != null) dismissGrab(anilistId, episode)
    broadcastQueue(appCtx)
    return true
  })

  ipcMain.handle('seasonal:pruneByProgress', (_e, progressById = {}) => {
    pruneGrabsByProgress(progressById || {})
    broadcastQueue(appCtx)
    return true
  })

  ipcMain.on('seasonal:settingsUpdated', (_e, settings) => {
    if (appCtx?.seasonal) {
      appCtx.seasonal.settings = settings || null
      appCtx.seasonal.running = !!(settings?.autoGrab && settings?.enabled)
    }
  })

  debug('seasonal IPC registered')
}

function broadcastQueue (appCtx) {
  try {
    appCtx?.mainWindow?.webContents?.send('seasonal:queueUpdated', getGrabs().slice(0, 100))
  } catch (_) {}
}
