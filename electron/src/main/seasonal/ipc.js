import { ipcMain } from 'electron'
import { searchNyaa, searchNyaaTop, fetchNyaaAnimeRss, searchNyaaFirstHit, nyaaViewStatus } from './nyaa.js'
import { searchAnimetoshoByEid, searchAnimetoshoByAid, searchAnimetoshoByTitle, searchAnimetoshoTorznab, fetchAnimetoshoMirrors, fetchAnimetoshoByHash, fetchAnimetoshoHashRecord, findAnimetoshoRelease } from './animetosho.js'
import { searchNewznab, fetchNzbContent, reportNzbDownload, newznabCaps, AMENZB_BASE } from './newznab.js'
import { normalizeIndexerBase, NEWZNAB_HOST } from '../../../../common/modules/seasonal/grab/usenetIndexers.js'
import { enqueueNzb, watchNzbJob } from './sabnzbd.js'
import { downloadNzb } from './usenetFetch.js'
import { nzbManifestFromXml, nzbSelectionByNames, trimNzb } from '@/modules/seasonal/grab/nzbManifest.js'
import { nzbIndexerOf } from '@/modules/seasonal/grab/usenetIndexers.js'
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
  declineGrab,
  undeclineGrab,
  isDeclined,
  pruneGrabsByProgress
} from './ledger.js'
import { sanitizePossiblyInaccurate } from '../../../../common/modules/seasonal/grab/possiblyInaccurate.js'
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

  ipcMain.handle('seasonal:searchNyaaTop', async (_e, query, opts = {}) => {
    try {
      return { ok: true, items: await searchNyaaTop(query, opts) }
    } catch (error) {
      debug('top search failed', error)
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
      // Anime Tosho NEW's Torznab API by MyAnimeList id: the cascade's first Anime Tosho
      // question. Its rows are candidates (AT's AniDB tagging is imperfect), never proof.
      if (opts.torznab) {
        return { ok: true, items: await searchAnimetoshoTorznab({ malId: opts.malId, episode: opts.episode, movie: !!opts.movie, deadlineAt: opts.deadlineAt }) }
      }
      // Three addressing modes, picked by what the caller knows. eid and aid are separate
      // requests rather than one merged call because the caller fans them out in parallel
      // and merges by hash itself.
      if (opts.eid) return { ok: true, items: await searchAnimetoshoByEid(opts.eid, { deadlineAt: opts.deadlineAt }) }
      if (opts.aid) return { ok: true, items: await searchAnimetoshoByAid(opts.aid, { limit: opts.limit, deadlineAt: opts.deadlineAt }) }
      // The title route also reports the AniDB anime id it read off the results, which is
      // the id ani.zip failed to supply — the caller can reuse it for the other
      // id-addressed hosts instead of discovering it twice.
      const { items, anidbAid } = await searchAnimetoshoByTitle(opts)
      return { ok: true, items, anidbAid }
    } catch (error) {
      debug('animetosho failed', error)
      return { ok: false, error: error?.message || String(error), items: [] }
    }
  })

  // Deletion safety: the status nyaa answers for one canonical view URL. Never throws; a
  // missing status reads as "cannot confirm", which fails the delivery closed.
  ipcMain.handle('seasonal:nyaaExists', async (_e, url) => {
    try {
      return await nyaaViewStatus(String(url || ''))
    } catch (error) {
      debug('nyaaExists failed', error)
      return { ok: false, status: null, error: error?.message || String(error) }
    }
  })

  ipcMain.handle('seasonal:searchNewznab', async (_e, opts = {}) => {
    try {
      // aniNZB is retired (usenetIndexers.js): it no longer answers, so it is never asked.
      if (opts.indexer === 'aninzb') return { ok: false, error: 'aniNZB is retired', code: 'retired', items: [] }
      // The user's own indexer (`{ id, baseUrl, limits }`): asked on its own https base only, rows filed under the one Newznab host.
      const spec = opts.indexer && typeof opts.indexer === 'object' ? opts.indexer : null
      const base = spec ? normalizeIndexerBase(spec.baseUrl) : AMENZB_BASE
      if (!base) return { ok: false, error: 'indexer base URL must be https', code: 'bad_base', items: [] }
      const items = await searchNewznab({
        baseUrl: base,
        apikey: opts.apikey,
        q: opts.q,
        infoHash: opts.infoHash,
        animeId: spec ? undefined : opts.animeId,
        cat: opts.cat,
        t: opts.t,
        limit: opts.limit,
        host: spec ? NEWZNAB_HOST : 'amenzb',
        ...(spec ? { indexer: { id: String(spec.id), baseUrl: base, limits: spec.limits } } : {})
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

  /** One of the user's indexers' caps (`t=caps`, read once a day): limits, search functions, the anime category. */
  ipcMain.handle('seasonal:newznabCaps', async (_e, opts = {}) => {
    try {
      return { ok: true, caps: await newznabCaps({ indexer: opts.indexer, apikey: opts.apikey }) }
    } catch (error) {
      return { ok: false, error: error?.message || String(error), code: error?.code, caps: null }
    }
  })

  ipcMain.handle('seasonal:enqueueNzb', async (_e, opts = {}) => {
    try {
      let nzbContent = opts.nzbContent
      if (!nzbContent && opts.nzbUrl) {
        nzbContent = await fetchNzbContent(opts.nzbUrl, opts.apikey, opts.indexer)
      }
      // A selection the screen proved (`nzbSelection`): the download client gets an NZB of those files and their repair sets only,
      // never the whole post. A post whose files no longer carry the selected names is not the one proven: nothing is queued.
      if (opts.selection) {
        if (!nzbContent) return { ok: false, error: 'The NZB could not be fetched to select its files.' }
        const keep = nzbSelectionByNames(nzbManifestFromXml(nzbContent, opts.name), opts.selection)
        if (!keep) return { ok: false, error: 'The NZB no longer holds the files AutoGrab proved.' }
        nzbContent = trimNzb(nzbContent, keep)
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
      const nzb = opts.nzbContent || (opts.nzbUrl ? await fetchNzbContent(opts.nzbUrl, opts.apikey, opts.indexer) : '')
      if (!nzb) {
        return { ok: false, reason: 'bad_nzb', detail: 'The NZB could not be fetched.' }
      }
      // The selected episode's files, never the post's largest file, when the caller proved a selection.
      let result
      if (opts.selection) {
        const keep = nzbSelectionByNames(nzbManifestFromXml(nzb, opts.name), opts.selection)
        if (!keep) return { ok: false, reason: 'bad_nzb', detail: 'The NZB no longer holds the selected files.' }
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

  ipcMain.handle('seasonal:toshoFind', async (_e, opts = {}) => {
    try {
      const row = await findAnimetoshoRelease(opts)
      if (!row) return { ok: false, reason: 'not_found' }
      // Mirrors come inline from the episode endpoint; scrape the listing only when the
      // row arrived from an endpoint that does not carry them.
      const mirrors = row.mirrors?.length
        ? row.mirrors
        : (row.toshoUrl ? await fetchAnimetoshoMirrors(row.toshoUrl) : [])
      return { ok: true, row: { ...row, mirrors } }
    } catch (error) {
      debug('toshoFind failed', error)
      return { ok: false, reason: 'error', error: error?.message || String(error) }
    }
  })

  /**
   * An NZB's manifest (nzbManifest.js): every posted file's name and decoded size, PAR2 and archive sets apart. AutoGrab's NZB
   * screen proves and selects a Usenet post by these files before anything downloads. `{ ok: false }` when the NZB cannot be read.
   */
  ipcMain.handle('seasonal:nzbManifest', async (_e, opts = {}) => {
    try {
      if (!opts.nzbUrl) return { ok: false, error: 'missing nzb url' }
      const manifest = nzbManifestFromXml(await fetchNzbContent(opts.nzbUrl, opts.apikey, opts.indexer), opts.name)
      return manifest ? { ok: true, manifest } : { ok: false, error: 'The NZB holds no files.' }
    } catch (error) {
      debug('nzbManifest failed', error)
      return { ok: false, error: error?.message || String(error) }
    }
  })

  ipcMain.handle('seasonal:toshoByHash', async (_e, hashes) => {
    try {
      // Matches the renderer's own ceiling; a lower cap here would silently drop the
      // SeaDex rows it deliberately added on top of the ranked ones.
      const list = (Array.isArray(hashes) ? hashes : [hashes]).filter(Boolean).slice(0, 12)
      const rows = await Promise.all(list.map((h) => fetchAnimetoshoByHash(h)))
      return { ok: true, rows: rows.filter(Boolean) }
    } catch (error) {
      debug('toshoByHash failed', error)
      return { ok: false, rows: [] }
    }
  })

  // Deletion safety for a torrent with no nyaa listing of its own: Anime Tosho's raw record of its
  // hash. Never throws; no answer reads as "cannot confirm", which fails the delivery closed.
  ipcMain.handle('seasonal:toshoHashRecord', async (_e, url) => {
    try {
      return await fetchAnimetoshoHashRecord(String(url || ''))
    } catch (error) {
      debug('toshoHashRecord failed', error)
      return { status: null, error: error?.message || String(error) }
    }
  })

  ipcMain.handle('seasonal:toshoMirrors', async (_e, url) => {
    try {
      return { ok: true, mirrors: await fetchAnimetoshoMirrors(url) }
    } catch (error) {
      debug('toshoMirrors failed', error)
      return { ok: false, mirrors: [], error: error?.message || String(error) }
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
      deadRetries: Number(grab?.deadRetries) || 0
    }
  })

  // What AutoGrab's last walk for this episode refused only for lack of proof (the torrent modal's
  // "Possibly inaccurate" section).
  ipcMain.handle('seasonal:possiblyInaccurate', (_e, { anilistId, episode } = {}) => {
    const grab = anilistId != null && episode != null ? getGrab(anilistId, episode) : null
    return sanitizePossiblyInaccurate(grab?.possiblyInaccurate)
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

  ipcMain.handle('seasonal:declineGrab', (_e, { anilistId, episode, reason } = {}) => {
    if (anilistId != null && episode != null) declineGrab(anilistId, episode, reason)
    broadcastQueue(appCtx)
    return true
  })

  ipcMain.handle('seasonal:undeclineGrab', (_e, { anilistId, episode } = {}) => {
    if (anilistId != null && episode != null) undeclineGrab(anilistId, episode)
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
