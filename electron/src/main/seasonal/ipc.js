import { ipcMain } from 'electron'
import { fetchNzbContent, reportNzbDownload } from './newznab.js'
import { enqueueNzb, watchNzbJob } from './sabnzbd.js'
import { downloadNzb } from './usenetFetch.js'
import { nzbManifestFromXml, nzbSelectionFor, trimNzb } from '@/modules/seasonal/grab/nzbManifest.js'
import { nzbIndexerOf } from '@/modules/seasonal/grab/usenetIndexers.js'
import {
  loadLedger,
  getGrabs,
  isSeenHash,
  isClaimed,
  getGrab,
  markSeen,
  upsertGrab,
  dismissGrab,
  declineGrab,
  declineGrabsOfHash,
  undeclineGrab,
  isDeclined,
  pruneGrabsByProgress
} from './ledger.js'
import Debug from 'debug'
const debug = Debug('ui:seasonal:ipc')

/**
 * @param {import('../app.js').default} appCtx
 */
export function registerSeasonalIpc (appCtx) {
  loadLedger()

  ipcMain.handle('seasonal:getQueue', () => getGrabs().slice(0, 100))

  ipcMain.handle('seasonal:enqueueNzb', async (_e, opts = {}) => {
    try {
      let nzbContent = opts.nzbContent
      if (!nzbContent && opts.nzbUrl) {
        nzbContent = await fetchNzbContent(opts.nzbUrl, opts.apikey)
      }
      // A selection the screen proved (`nzbSelection`): the download client gets an NZB of those files and their repair sets only,
      // never the whole post. A post whose files no longer carry the selected names is not the one proven: nothing is queued.
      // A hand queue's asked episode (`{ episodes }`): that episode's files by name, else the whole post.
      if (opts.selection) {
        if (!nzbContent) return { ok: false, error: 'The NZB could not be fetched to select its files.' }
        const { keep, refused } = nzbSelectionFor(nzbManifestFromXml(nzbContent, opts.name), opts.selection)
        if (refused) return { ok: false, error: 'The NZB no longer holds the files proven for this episode.' }
        if (keep) nzbContent = trimNzb(nzbContent, keep)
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
      // The indexer that served the NZB hears how it downloaded (its Health indicator), as from the built-in downloader: the download
      // client's history is polled for the job until it finishes. Never delays or changes the enqueue's result.
      if (result?.ok && result.id && opts.nzbUrl && nzbIndexerOf(opts.nzbUrl)) {
        watchNzbJob({ opts: { client: opts.client || 'sabnzbd', url: opts.url, apiKey: opts.apiKey, username: opts.username, password: opts.password },
          id: result.id,
          onOutcome: (outcome) => reportNzbDownload({ nzbUrl: opts.nzbUrl, nzb: nzbContent || '', result: outcome, apikey: opts.apikey }) })
      }
      return result
    } catch (error) {
      debug('enqueueNzb failed', error)
      return { ok: false, error: error?.message || String(error) }
    }
  })

  /**
   * Built-in Usenet download, healthy case only.
   *
   * Returns a structured failure rather than throwing, because the caller's job on
   * failure is to offer the download-client route — it needs to know *why* to say
   * something useful, and "needs extraction" and "provider not configured" lead to very
   * different advice.
   */
  ipcMain.handle('seasonal:downloadNzbDirect', async (_e, opts = {}) => {
    try {
      const provider = opts.provider || {}
      if (!provider.host) {
        return { ok: false, reason: 'no_provider', detail: 'No Usenet provider is configured.' }
      }
      const nzb = opts.nzbContent || (opts.nzbUrl ? await fetchNzbContent(opts.nzbUrl, opts.apikey) : '')
      if (!nzb) {
        return { ok: false, reason: 'bad_nzb', detail: 'The NZB could not be fetched.' }
      }
      // The selected episode's files, never the post's largest file, when the caller proved a selection or named the episode
      // (`{ episodes }`: that episode's files by name). With neither, the largest file.
      let result
      const { keep, refused } = nzbSelectionFor(opts.selection ? nzbManifestFromXml(nzb, opts.name) : null, opts.selection)
      if (refused) return { ok: false, reason: 'bad_nzb', detail: 'The NZB no longer holds the selected files.' }
      if (keep) {
        result = await downloadNzb({ nzb, destDir: opts.destDir, server: provider, selectedFiles: keep })
      } else {
        result = await downloadNzb({ nzb, destDir: opts.destDir, server: provider })
      }
      // The indexer that served the NZB hears how it downloaded (its Health indicator); never delays or changes the result.
      if (opts.nzbUrl) reportNzbDownload({ nzbUrl: opts.nzbUrl, nzb, result, apikey: opts.apikey }).catch(() => {})
      return result
    } catch (error) {
      debug('downloadNzbDirect failed', error)
      return { ok: false, reason: 'transport', detail: error?.message || String(error) }
    }
  })

  ipcMain.handle('seasonal:ledgerFlags', (_e, { infoHash, anilistId, episode } = {}) => {
    const grab = anilistId != null && episode != null ? getGrab(anilistId, episode) : null
    return {
      seenHash: !!(infoHash && isSeenHash(infoHash)),
      claimedEpisode: anilistId != null && episode != null ? isClaimed(anilistId, episode) : false,
      declined: anilistId != null && episode != null ? isDeclined(anilistId, episode) : false,
      grabStatus: grab?.status || null,
      // With the status, enough for the sweep to tell a used-up dead-swarm cap (`deadRetriesExhausted`).
      grabReason: grab?.reason || null,
      // The release the episode's last try took: after a download that moved nothing, the next pick is asked for without it.
      grabHash: grab?.hash || null,
      deadRetries: Number(grab?.deadRetries) || 0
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

  ipcMain.handle('seasonal:declineGrab', (_e, { anilistId, episode, infoHash, reason } = {}) => {
    // By torrent (the viewer removed it in Downloads): every episode AutoGrab took from it, or the one named.
    if (infoHash) declineGrabsOfHash(infoHash, { episode, reason })
    else if (anilistId != null && episode != null) declineGrab(anilistId, episode, reason)
    broadcastQueue(appCtx)
    return true
  })

  ipcMain.handle('seasonal:undeclineGrab', (_e, { anilistId, episode } = {}) => {
    if (anilistId != null && episode != null) undeclineGrab(anilistId, episode)
    return true
  })

  ipcMain.handle('seasonal:pruneByProgress', (_e, progressById = {}) => {
    // Broadcast only when a row went: every broadcast makes the renderer recompute the decision queue and the posters.
    if (pruneGrabsByProgress(progressById || {})) broadcastQueue(appCtx)
    return true
  })

  debug('seasonal IPC registered')
}

function broadcastQueue (appCtx) {
  try {
    appCtx?.mainWindow?.webContents?.send('seasonal:queueUpdated', getGrabs().slice(0, 100))
  } catch (_) {}
}
