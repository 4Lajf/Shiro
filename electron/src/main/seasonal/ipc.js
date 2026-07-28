import { ipcMain } from 'electron'
import { searchNyaa, fetchNyaaAnimeRss, searchNyaaFirstHit } from './nyaa.js'
import { searchAnimetoshoByEid, searchAnimetoshoByTitle } from './animetosho.js'
import { searchTsukihimeByAnilist, searchTsukihimeByAnidb, searchTsukihimeTorrents } from './tsukihime.js'
import { searchNewznab, fetchNzbContent, AMENZB_BASE, ANINZB_BASE } from './newznab.js'
import { enqueueNzb } from './sabnzbd.js'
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

  ipcMain.handle('seasonal:searchNyaaFirstHit', async (_e, queries, opts = {}) => {
    try {
      const { items, query } = await searchNyaaFirstHit(queries, opts)
      return { ok: true, items, query }
    } catch (error) {
      debug('firstHit failed', error)
      return { ok: false, error: error?.message || String(error), items: [], query: '' }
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

  ipcMain.handle('seasonal:searchAnimetosho', async (_e, opts = {}) => {
    try {
      const items = opts.eid
        ? await searchAnimetoshoByEid(opts.eid)
        : await searchAnimetoshoByTitle(opts)
      return { ok: true, items }
    } catch (error) {
      debug('animetosho failed', error)
      return { ok: false, error: error?.message || String(error), items: [] }
    }
  })

  ipcMain.handle('seasonal:searchTsukihime', async (_e, opts = {}) => {
    try {
      let items = []
      if (opts.anilistId) {
        items = await searchTsukihimeByAnilist(opts.anilistId, opts.episode, { adult: !!opts.adult })
      } else if (opts.anidbAid) {
        items = await searchTsukihimeByAnidb(opts.anidbAid, opts.episode, { adult: !!opts.adult })
      } else if (opts.q) {
        items = await searchTsukihimeTorrents(opts.q, { adult: !!opts.adult })
      }
      return { ok: true, items }
    } catch (error) {
      debug('tsukihime failed', error)
      return { ok: false, error: error?.message || String(error), items: [] }
    }
  })

  ipcMain.handle('seasonal:searchNewznab', async (_e, opts = {}) => {
    try {
      const indexer = opts.indexer === 'aninzb' ? 'aninzb' : 'amenzb'
      const baseUrl = indexer === 'aninzb' ? ANINZB_BASE : AMENZB_BASE
      const items = await searchNewznab({
        baseUrl,
        apikey: opts.apikey,
        q: opts.q,
        infoHash: opts.infoHash,
        animeId: opts.animeId,
        cat: opts.cat,
        host: indexer
      })
      return { ok: true, items }
    } catch (error) {
      debug('newznab failed', error)
      return {
        ok: false,
        error: error?.message || String(error),
        code: error?.code,
        items: []
      }
    }
  })

  ipcMain.handle('seasonal:enqueueNzb', async (_e, opts = {}) => {
    try {
      let nzbContent = opts.nzbContent
      if (!nzbContent && opts.nzbUrl) {
        nzbContent = await fetchNzbContent(opts.nzbUrl, opts.apikey)
      }
      const result = await enqueueNzb({
        client: opts.client || 'sabnzbd',
        url: opts.url,
        apiKey: opts.apiKey,
        username: opts.username,
        password: opts.password,
        category: opts.category,
        nzbContent,
        nzbUrl: nzbContent ? undefined : opts.nzbUrl,
        name: opts.name
      })
      return result
    } catch (error) {
      debug('enqueueNzb failed', error)
      return { ok: false, error: error?.message || String(error) }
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
