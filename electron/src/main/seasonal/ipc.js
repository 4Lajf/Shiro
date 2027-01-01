import { ipcMain, app } from 'electron'
import { join } from 'node:path'
import * as libraryFs from '../libraryFs.js'
import { fetchNzbContent, reportNzbDownload, listsFiles, INDEXER_KEY_REFUSED, INDEXER_POST_GONE } from './newznab.js'
import { enqueueNzb, watchNzbJob, nzbJobOutcome } from './sabnzbd.js'
import { downloadNzb, FAILURE_TEXT } from './usenetFetch.js'
import { createUnfinishedFiles } from './unfinishedFiles.js'
import { createTurns } from './turns.js'
import { nzbManifestFromXml, trimNzb } from '@/modules/seasonal/grab/nzbManifest.js'
import { nzbSelectionFor, isEpisodeUnclear } from '@/modules/seasonal/grab/nzbSelection.js'
import { nzbIndexerOf, INDEXER_DAILY_LIMIT } from '@/modules/seasonal/grab/usenetIndexers.js'
import { nzbProblem } from '@/modules/seasonal/grab/nzbLimits.js'
import {
  loadLedger,
  ledgerUnread,
  getGrabs,
  isSeenHash,
  countFromZero,
  isClaimed,
  getGrab,
  markSeen,
  upsertGrab,
  dismissGrab,
  declineGrab,
  declineGrabs,
  declineGrabsOfHash,
  undeclineGrab,
  isDeclined,
  pruneGrabsByProgress,
  usenetJobsCutOff
} from './ledger.js'
import Debug from 'debug'
const debug = Debug('ui:seasonal:ipc')

/** Built-in Usenet downloads in flight, by the renderer's id: what `seasonal:cancelNzbDirect` stops. */
const directDownloads = new Map()
/** One of them runs at a time, the others wait (turns.js). */
const turns = createTurns()
const unfinished = createUnfinishedFiles(() => join(app.getPath('userData'), 'seasonal', 'usenet-unfinished.json'))
/** An NZB longer than the app reads (newznab.js). @param {any} error */
const isTooLarge = (error) => /provider_response_too_large/i.test(String(error?.message || error || ''))
/**
 * What the Usenet site did when its NZB could not be fetched. `post_gone`: it says that it has no such download. Any other failure, and an
 * answer that is no NZB at all (a page that says it is down), is the site's own and says nothing of the download.
 * @param {any} error
 */
function siteFailure (error) {
  if (error?.code === INDEXER_KEY_REFUSED) return 'key_refused'
  if (error?.code === INDEXER_DAILY_LIMIT) return 'day_limit'
  if (isTooLarge(error)) return 'bad_nzb'
  return error?.code === INDEXER_POST_GONE || /^HTTP (?:404|410)\b/.test(String(error?.message || '')) ? 'post_gone' : 'site_unreachable'
}
/** How often a running download's progress reaches the window. */
const PROGRESS_INTERVAL_MS = 250

/**
 * @param {import('../app.js').default} appCtx
 */
export function registerSeasonalIpc (appCtx) {
  loadLedger()
  unfinished.clean().then((removed) => { if (removed) debug(`removed ${removed} unfinished file(s) of an earlier run`) }).catch((error) => debug('cleaning up failed', error))
  /** The pages watched already. @type {WeakSet<object>} */
  const watchedPages = new WeakSet()
  /** A page that is loaded again, crashes or closes can no longer say what became of its downloads: they stop with it. */
  const stopWithPage = (page) => {
    if (watchedPages.has(page) || typeof page?.on !== 'function') return
    watchedPages.add(page)
    const gone = () => {
      const ids = new Set(directDownloads.keys())
      if (!ids.size) return
      for (const controller of directDownloads.values()) controller.abort()
      usenetJobsCutOff(ids)
    }
    for (const event of ['did-navigate', 'render-process-gone', 'destroyed']) page.on(event, gone)
  }
  /**
   * Whether a message came from the app's own window. Handing a download to the download program, fetching one with the
   * built-in downloader (into a folder the message names) and asking the program about a job (with its password) are for
   * the app's page alone (security audit 2026-11-12: none of the three looked at who asked).
   */
  const fromAppWindow = (event) => {
    const page = appCtx?.mainWindow
    if (!page || page.isDestroyed?.() || event?.sender !== page.webContents) return false
    if (event.senderFrame != null && event.senderFrame.parent !== null) return false
    return true
  }
  const NOT_THE_APP = 'Only the app itself can start a download.'

  ipcMain.handle('seasonal:getQueue', (_e) => {
    if (!fromAppWindow(_e)) return []
    return getGrabs().slice(0, 100)
  })

  ipcMain.handle('seasonal:enqueueNzb', async (_e, opts = {}) => {
    if (!fromAppWindow(_e)) return { ok: false, error: NOT_THE_APP }
    try {
      let nzbContent = opts.nzbContent
      if (!nzbContent && opts.nzbUrl) {
        try {
          nzbContent = await fetchNzbContent(opts.nzbUrl, opts.apikey)
        } catch (error) {
          // The Usenet site's failure, never to be told as the download program's.
          debug('enqueueNzb: NZB fetch failed', error?.message)
          const reason = siteFailure(error)
          return { ok: false, reason, error: reason === 'key_refused' ? FAILURE_TEXT.key_refused : error?.message || String(error) }
        }
        // Never fall back to passing an uninspected raw nzbUrl if fetching returned empty, nor hand on a page that is no NZB.
        if (!listsFiles(nzbContent)) {
          return { ok: false, reason: 'site_unreachable', error: FAILURE_TEXT.site_unreachable }
        }
      }
      // An NZB that is too large, or not shaped like one, is not read and not handed on (nzbLimits.js).
      if (nzbContent && nzbProblem(nzbContent)) {
        debug(`enqueueNzb: NZB not read (${nzbProblem(nzbContent)})`)
        return { ok: false, reason: 'bad_nzb', error: FAILURE_TEXT.bad_nzb }
      }
      // A selection the screen proved (`nzbSelection`): the download client gets an NZB of those files and their repair sets only,
      // never the whole post. A post whose files no longer carry the selected names is not the one proven: nothing is queued.
      // A hand queue's asked episode (`{ episodes }`): that episode's files by name, else the whole post.
      // An automatic download the server proved no files for (`{ automatic: true }`): the post's videos and what belongs to them;
      // a post that names no video is not handed over (`notAutomatic`).
      // No selection: the whole post. Whatever the selection, a file the app never downloads (a program, a script, a shortcut)
      // is never in what the download program is handed (security audit 2026-11-12).
      if (opts.selection && !nzbContent) return { ok: false, error: 'The NZB could not be fetched to select its files.' }
      if (nzbContent) {
        const { keep, refused } = nzbSelectionFor(nzbManifestFromXml(nzbContent, opts.name), opts.selection)
        if (refused && opts.selection?.automatic === true) return { ok: false, notAutomatic: true, error: 'This Usenet download names no video file, so it was not downloaded automatically.' }
        if (refused && (Array.isArray(opts.selection?.files) || opts.selection?.archive)) return { ok: false, error: 'The NZB no longer holds the files proven for this episode.' }
        if (refused) return { ok: false, error: 'This Usenet download holds only programs or scripts, which Shiro never downloads.' }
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
   * How a job handed to the download program ended, asked once (AutoGrab's check of a post it handed over, nzbJobRetry.js):
   * `{ ok, repaired?, reason? }`, or null while it runs or when the program does not answer.
   */
  ipcMain.handle('seasonal:nzbJobOutcome', async (_e, opts = {}) => {
    if (!fromAppWindow(_e)) return null
    try {
      return await nzbJobOutcome({ client: opts.client || 'sabnzbd', url: opts.url, apiKey: opts.apiKey, username: opts.username, password: opts.password }, String(opts.id || ''))
    } catch (error) {
      debug('nzbJobOutcome failed', error)
      return null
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
  ipcMain.handle('seasonal:downloadNzbDirect', async (e, opts = {}) => {
    if (!fromAppWindow(e)) return { ok: false, reason: 'connection', detail: NOT_THE_APP }
    // The renderer names the download (`id`) so it can follow its progress (`seasonal:nzbProgress`) and cancel it
    // (`seasonal:cancelNzbDirect`) while this call is still waiting.
    const id = typeof opts.id === 'string' && opts.id ? opts.id : null
    const controller = new AbortController()
    if (id) directDownloads.set(id, controller)
    stopWithPage(e.sender)
    let isMyTurn = false
    /** @type {string[]} */
    const made = []
    let lastSent = 0
    /** At most a few updates a second reach the window, and always the last one. */
    const onProgress = (p) => {
      if (!id) return
      const now = Date.now()
      if (now - lastSent < PROGRESS_INTERVAL_MS && p.done < p.segments) return
      lastSent = now
      try { e?.sender?.send?.('seasonal:nzbProgress', { id, received: p.received, total: p.total }) } catch (_) {}
    }
    const tell = (/** @type {any} */ payload) => { if (id) try { e?.sender?.send?.('seasonal:nzbProgress', { id, ...payload }) } catch (_) {} }
    try {
      const provider = opts.provider || {}
      if (!provider.host) return { ok: false, reason: 'no_provider', detail: FAILURE_TEXT.no_provider }
      // Never a temporary folder: with no download folder chosen the viewer is told before anything is fetched.
      const rawDestDir = String(opts.destDir || '').trim()
      if (!rawDestDir) return { ok: false, reason: 'no_folder', detail: FAILURE_TEXT.no_folder }
      // Restrict built-in Usenet downloads strictly to registered library/download roots.
      const rootCheck = await libraryFs.isPathInRegisteredRoots(rawDestDir)
      if (!rootCheck.allowed || !rootCheck.resolvedPath) {
        return { ok: false, reason: 'cannot_write', detail: FAILURE_TEXT.cannot_write }
      }
      // Its turn comes before its NZB is fetched: one that is stopped while it waits costs nothing of the site's allowance for the day.
      const waits = turns.isTaken
      if (waits) tell({ waiting: true, received: 0, total: 0 })
      isMyTurn = await turns.take({ automatic: opts.automatic === true, signal: controller.signal })
      if (!isMyTurn) return { ok: false, reason: 'aborted', detail: FAILURE_TEXT.aborted }
      if (waits) tell({ received: 0, total: 0 })
      let nzb = opts.nzbContent || ''
      if (!nzb && opts.nzbUrl) {
        try {
          nzb = await fetchNzbContent(opts.nzbUrl, opts.apikey)
        } catch (error) {
          const msg = String(error?.message || error || '')
          debug('downloadNzbDirect: NZB fetch failed', msg)
          const reason = /daily.*limit|quota/i.test(msg) ? 'day_limit' : siteFailure(error)
          return { ok: false, reason, detail: reason === 'day_limit' ? msg || 'Daily limit reached for this Usenet site.' : FAILURE_TEXT[reason] }
        }
        if (!listsFiles(nzb)) return { ok: false, reason: 'site_unreachable', detail: FAILURE_TEXT.site_unreachable }
      }
      if (!nzb || nzbProblem(nzb)) return { ok: false, reason: 'bad_nzb', detail: FAILURE_TEXT.bad_nzb }
      if (controller.signal.aborted) return { ok: false, reason: 'aborted', detail: FAILURE_TEXT.aborted }
      // The selected episode's files, never the post's largest file, when the caller proved a selection or named the episode
      // (`{ episodes }`: that episode's files by name). With neither, the largest file.
      const manifest = opts.selection ? nzbManifestFromXml(nzb, opts.name) : null
      const { keep, refused } = nzbSelectionFor(manifest, opts.selection)
      if (refused) {
        if (manifest?.archive && opts.selection?.automatic === true) {
          return { ok: false, reason: 'needs_extraction', detail: FAILURE_TEXT.needs_extraction }
        }
        return { ok: false, reason: 'bad_nzb', detail: FAILURE_TEXT.bad_nzb }
      }
      if (isEpisodeUnclear(manifest, opts.selection)) return { ok: false, reason: 'episode_unclear', detail: FAILURE_TEXT.episode_unclear }
      const result = await downloadNzb({
        nzb,
        destDir: rootCheck.resolvedPath,
        server: provider,
        ...(keep ? { selectedFiles: keep } : {}),
        onProgress,
        onUnfinished: (file) => { made.push(file); return unfinished.made(file) },
        signal: controller.signal
      })
      // The indexer that served the NZB hears how it downloaded (its Health indicator); never delays or changes the result.
      if (opts.nzbUrl) reportNzbDownload({ nzbUrl: opts.nzbUrl, nzb, result: result.leftOut ? { ok: false, reason: result.leftOut } : result, apikey: opts.apikey }).catch(() => {})
      return result
    } catch (error) {
      debug('downloadNzbDirect failed', error)
      return { ok: false, reason: 'connection', detail: FAILURE_TEXT.connection }
    } finally {
      if (isMyTurn) turns.done()
      if (id && directDownloads.get(id) === controller) directDownloads.delete(id)
      if (made.length) await unfinished.over(made).catch(() => {})
    }
  })

  /** Stops a running built-in download: its connections close and its unfinished file is deleted. */
  ipcMain.handle('seasonal:cancelNzbDirect', (_e, id) => {
    if (!fromAppWindow(_e)) return false // only the app's own window stops a download (open work 5.48)
    const controller = directDownloads.get(String(id || ''))
    if (!controller) return false
    controller.abort()
    return true
  })

  ipcMain.handle('seasonal:ledgerFlags', (_e, { infoHash, anilistId, episode } = {}) => {
    if (!fromAppWindow(_e)) return { seenHash: false, claimedEpisode: false, declined: false, grabStatus: null, grabReason: null, grabHash: null, deadRetries: 0, grabUpdatedAt: 0, grabNzbJob: null, grabUsenetJob: null, grabByHand: false, nzbFailed: [], nzbAside: null, besideLost: null }
    const grab = anilistId != null && episode != null ? getGrab(anilistId, episode) : null
    return {
      // The record's file could not be read just now: an automatic check leaves the episode for the next one (client.js).
      unread: ledgerUnread(),
      // Asked with the episode, it answers for that episode: a pack taken for one episode is not "tried" for the next (ledger.js).
      seenHash: !!(infoHash && isSeenHash(infoHash, anilistId != null && episode != null ? { anilistId, episode } : null)),
      claimedEpisode: anilistId != null && episode != null ? isClaimed(anilistId, episode) : false,
      declined: anilistId != null && episode != null ? isDeclined(anilistId, episode) : false,
      grabStatus: grab?.status || null,
      // With the status, enough for the sweep to tell a used-up dead-swarm cap (`deadRetriesExhausted`).
      grabReason: grab?.reason || null,
      // The release the episode's last try took: after a download that moved nothing, the next pick is asked for without it.
      grabHash: grab?.hash || null,
      deadRetries: Number(grab?.deadRetries) || 0,
      // When the record was last written: a given-up episode is looked at again a day later (hashRematch.js giveUpReopens).
      grabUpdatedAt: Number(grab?.updatedAt) || 0,
      // A post handed to the Usenet download program, and the posts that program failed on for this episode (nzbJobRetry.js).
      grabNzbJob: grab?.nzbJob || null,
      // The built-in Usenet download the record stands for (usenetJobs.js), and whether the viewer handed the post over by hand.
      grabUsenetJob: grab?.usenetJob || null,
      grabByHand: grab?.byHand === true,
      nzbFailed: Array.isArray(grab?.nzbFailed) ? grab.nzbFailed : [],
      // The posts whose site did not give them, left out for some hours (nzbJobRetry.js `postsAside`).
      nzbAside: grab?.nzbAside && typeof grab.nzbAside === 'object' ? grab.nzbAside : null,
      // The downloads of this episode that lost to a second one started beside them (besideRace.js): left out of the next pick for a day.
      besideLost: grab?.besideLost && typeof grab.besideLost === 'object' ? grab.besideLost : null
    }
  })

  ipcMain.handle('seasonal:markSeen', (_e, item) => {
    if (!fromAppWindow(_e)) return false
    markSeen(item || {})
    return true
  })

  ipcMain.handle('seasonal:upsertGrab', (_e, event) => {
    if (!fromAppWindow(_e)) return false
    upsertGrab(event || {})
    broadcastQueue(appCtx)
    return true
  })

  ipcMain.handle('seasonal:dismissGrab', (_e, { anilistId, episode } = {}) => {
    if (!fromAppWindow(_e)) return false
    if (anilistId != null && episode != null) dismissGrab(anilistId, episode)
    broadcastQueue(appCtx)
    return true
  })

  ipcMain.handle('seasonal:declineGrab', (_e, { anilistId, episode, infoHash, reason } = {}) => {
    if (!fromAppWindow(_e)) return false
    // By torrent (the viewer removed it in Downloads): every episode AutoGrab took from it, or the one named.
    if (infoHash) declineGrabsOfHash(infoHash, { episode, reason })
    else if (anilistId != null && episode != null) declineGrab(anilistId, episode, reason)
    broadcastQueue(appCtx)
    return true
  })

  ipcMain.handle('seasonal:declineGrabs', (_e, items = []) => {
    if (!fromAppWindow(_e)) return false
    if (declineGrabs(items)) broadcastQueue(appCtx)
    return true
  })

  ipcMain.handle('seasonal:undeclineGrab', (_e, { anilistId, episode } = {}) => {
    if (!fromAppWindow(_e)) return false
    if (anilistId != null && episode != null) undeclineGrab(anilistId, episode)
    return true
  })

  ipcMain.handle('seasonal:pruneByProgress', (_e, progressById = {}) => {
    if (!fromAppWindow(_e)) return false
    // Broadcast only when a row went: every broadcast makes the renderer recompute the decision queue and the posters.
    // `fromZero`: the shows now known to have an episode 0 (grab/ownNumbers.js); their records are moved before any goes.
    const { fromZero, ...progress } = progressById || {}
    const isMoved = !!fromZero && countFromZero(fromZero)
    if (pruneGrabsByProgress(progress) || isMoved) broadcastQueue(appCtx)
    return true
  })

  debug('seasonal IPC registered')
}

function broadcastQueue (appCtx) {
  try {
    appCtx?.mainWindow?.webContents?.send('seasonal:queueUpdated', getGrabs().slice(0, 100))
  } catch (_) {}
}
