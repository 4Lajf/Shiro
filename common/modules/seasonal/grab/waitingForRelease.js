/**
 * The app's side of "episodes that could not be got arrive by themselves" (waitingEpisodes.js holds the rules and says why).
 * Kept in the GENERAL store under `waitingEpisodes`. Started by AutoGrab's client (client.js `startGrabClient`), which hands in its
 * own check of one episode and its record of grabs; the release window adds an episode that offered nothing; the Downloads drawer
 * lists `waitingShows` and removes a show's row.
 */
import { writable } from 'simple-store-svelte'
import { cache, caches } from '@/modules/cache.js'
import Helper from '@/modules/providers/helper.js'
import { status as networkStatus } from '@/modules/networking.js'
import { SEASONAL } from '@/modules/bridgeShiro.js'
import { getSeasonalSettings } from '../settings.js'
import { getSeasonalListEntries } from '../listTargets.js'
import { latestAiredEpisode, airingWindowState } from './airing.js'
import { releaseIndexClient } from './releaseIndexClient.js'
import { knowNumbers } from './ownNumbers.js'
import { notifyCanDownload, downloadNotesOn } from './notify.js'
import { nzbRowBlocked } from './usenetReady.js'
import { classifyNsfwMode } from './nsfwHosts.js'
import { settings as appSettings } from '@/modules/settings.js'
import { normalizeWaiting, waitedFor, actOnChange, catchUpPastDeclined, waitingRows, withOpened, withoutShow, withAnswer, waitPromise, pruned, isTakenRow, isArrivedRow, waitingKey, withoutRemovals, afterCatchUpRead, FOLLOWED_STATUSES } from './waitingEpisodes.js'
import { askedFrom, askedShows } from './whenAvailableCore.js'
import { isBacklogPaused, minAutoEpisode, checkAndPauseBacklog } from './backlogGuard.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:waiting')
const ENTRY = 'waitingEpisodes'
/** Every list status: a stored episode of a Planning or Paused show is waited for too, and Completed / Dropped must be seen to be left out. */
const ALL_STATUSES = ['CURRENT', 'REPEATING', 'PLANNING', 'PAUSED', 'COMPLETED', 'DROPPED']

/** The Downloads drawer's rows: `[{ anilistId, episodes, media, title }]`, one per show (waitingEpisodes.js `waitingRows`). */
export const waitingShows = writable(/** @type {Array<{ anilistId: number, episodes: number[], media: any, title: string | null }>} */ ([]))

/** @type {{ check: (ep: { anilistId: number, episode: number }) => Promise<any>, report?: (ep: { anilistId: number, episode: number }) => Promise<any>, grabQueue: { value: any[], subscribe: Function } } | null} */
let deps = null

const load = () => normalizeWaiting(cache.getEntry(caches.GENERAL, ENTRY))
/** The first episode the viewer asked this show for with "Download when available", or null (whenAvailableCore.js). @param {number} anilistId */
const asked = (anilistId) => askedFrom(getSeasonalSettings().perShow, anilistId)
/** @param {ReturnType<typeof normalizeWaiting>} value */
const save = (value) => cache.setEntry(caches.GENERAL, ENTRY, value)
/**
 * Whether a show is still airing, the day of its last episode included (airing.js; the timed check uses the same measure). Only
 * such a show's unwatched episodes are taken by themselves (owner 2026-11-13: "only airing shows that are not yet watched").
 * @param {any} media
 */
const airing = (media) => airingWindowState(media) !== 'closed'

/** Whether AutoGrab has the episode (downloading, downloaded or handed to Usenet). @param {number} anilistId @param {number} episode */
function taken (anilistId, episode) {
  const rows = deps?.grabQueue?.value || []
  return rows.some((r) => Number(r?.anilistId) === anilistId && Number(r?.episode) === episode && isTakenRow(r))
}

/**
 * An episode the automatic check passes over when it picks a show's next one (byItself.js `nextInOrder`): the app has it, or the
 * viewer removed it from what is waited for ("removing stops it"). The same two reasons the start's read passes one over for.
 * @param {number} anilistId @param {number} episode
 */
export function passedOver (anilistId, episode) {
  return taken(Number(anilistId), Number(episode)) || load().dropped.includes(waitingKey(anilistId, episode))
}

/** Whether the viewer deleted the episode's download (the main process's record). @param {{ anilistId: number, episode: number }} ep */
async function declined (ep) {
  try { return (await SEASONAL.ledgerFlags?.(ep))?.declined === true } catch { return false }
}

/** Whether the episode's download is there (not merely queued or running). @param {number} anilistId @param {number} episode */
function arrived (anilistId, episode) {
  const rows = deps?.grabQueue?.value || []
  return rows.some((r) => Number(r?.anilistId) === anilistId && Number(r?.episode) === episode && isArrivedRow(r))
}

/**
 * Whether the episode's own answer delivers a release now: true, false, or null when it cannot be read (no server connected, a
 * failed read). One read of the episode's file, kept ten minutes by the client; no search.
 * @param {{ anilistId: number, episode: number }} ep
 */
async function deliversNow (ep) {
  const client = releaseIndexClient()
  if (!client) return null
  const target = { anilistId: ep.anilistId, nextEpisode: ep.episode }
  try {
    await client.peek(target)
    if (afterCatchUpRead(client.status?.(target)) !== 'keep') return null
    const answer = client.answer(target)
    return answer ? !!answer.delivered : null
  } catch (e) {
    debug('the answer could not be read', e)
    return null
  }
}

/** The whole list, every status; empty when signed out, null when it cannot be read now. */
async function listEntries () {
  try {
    const entries = Helper.hasList() ? await getSeasonalListEntries({ statuses: ALL_STATUSES }) : []
    // Of the shows something is done for, also those on no list: the whole list can be thousands of lookups.
    const waited = new Set([...load().episodes.map((e) => e.anilistId), ...askedShows(getSeasonalSettings().perShow, () => null).map((show) => show.anilistId)])
    const listed = entries.filter((e) => FOLLOWED_STATUSES.has(e.status) || waited.has(Number(e.media?.id))).map((e) => e.media)
    for (const media of listed) waited.delete(Number(media?.id))
    await knowNumbers([...listed, ...[...waited].map((id) => cache.getMedia(id) || { id })])
    return entries
  } catch (e) {
    debug('list unavailable', e)
    return null
  }
}

// Signed out, AutoGrab downloads nothing (client.js runSweep): a waited-for episode then gets the Inbox line.
export const automaticDownloads = () => { const s = getSeasonalSettings(); return !!s.autoGrab && Helper.hasList() }

/**
 * What the app will do for a show's episode whose release window offers nothing ('arrives', 'note' or null: waitingEpisodes.js
 * `waitPromise`), read from the viewer's list itself: the same list a change is acted on with (`onWaitedChange`), so the window's
 * line and what then happens cannot differ. (A show's own data does not always carry its list entry: seen 2026-11-11, a show on
 * Watching was told "a note in your Inbox" and would have downloaded by itself.)
 * @param {number} anilistId
 * @returns {Promise<'arrives' | 'note' | null>}
 */
export async function waitPromiseFor (anilistId) {
  const entry = (await listEntries() || []).find((e) => Number(e?.media?.id) === Number(anilistId))
  return waitPromise({ notes: getSeasonalSettings().grabNotify !== false, status: entry?.status || entry?.media?.mediaListEntry?.status || null, autoGrab: automaticDownloads(), adultRefused: adultRefused(anilistId, entry?.media), asked: asked(anilistId) != null })
}

/**
 * Whether the show is one the viewer's adult-content setting refuses (as AutoGrab decides it: nsfwHosts.js). Read from the list
 * entry's show or the app's stored data; a show the app holds no data of is not refused here (its rows are still filtered by the
 * release window and by AutoGrab).
 * @param {number} anilistId @param {any} [media]
 */
export function adultRefused (anilistId, media) {
  const m = media?.id ? media : cache.getMedia(Number(anilistId))
  return !!m?.id && classifyNsfwMode(m, { adult: appSettings.value?.adult || 'none' }) == null
}

/** Work out the drawer's rows again (and forget what is done). */
export async function refreshWaitingShows () {
  const list = await listEntries()
  // A list that could not be read says nothing of what is done: nothing is forgotten, and the rows shown stay.
  if (!list && waitingShows.value.length) return
  const ctx = { entries: list || [], latestAired: latestAiredEpisode, taken, asked, airing }
  const stored = list ? pruned(load(), { ...ctx, arrived }) : load()
  if (list) save(stored)
  // A show the adult-content setting refuses is not listed (it stays stored: switching the setting back on lists it again).
  waitingShows.value = waitingRows({ stored, ...ctx }).filter((row) => !adultRefused(row.anilistId, row.media))
}

/**
 * The release window offered nothing to download for this episode (nobody sharing it, or no release found): it is waited for.
 * @param {{ anilistId: number, episode: number, title?: string | null }} ep `title`: the show's title as the window has it
 */
export function rememberEmptyWindow (ep) {
  const before = load()
  const after = withOpened(withoutRemovals(before, ep.anilistId), ep)
  if (after === before) return
  save(after)
  debug('waiting for', waitingKey(ep.anilistId, ep.episode))
  refreshWaitingShows().catch(() => {})
}

/**
 * The viewer asks for a show again ("Download when available"): the episodes removed from what is waited for count again.
 * @param {number} anilistId
 */
export function forgetRemovals (anilistId) {
  const before = load()
  const after = withoutRemovals(before, anilistId)
  if (after === before) return
  save(after)
  refreshWaitingShows().catch(() => {})
}

/**
 * The viewer removed a show's row: its episodes are no longer waited for (one click, no question).
 * @param {number} anilistId @param {number[]} episodes
 */
export function removeWaitingShow (anilistId, episodes) {
  save(withoutShow(load(), anilistId, episodes))
  waitingShows.value = waitingShows.value.filter((r) => r.anilistId !== Number(anilistId))
}

/**
 * Something changed for one episode (a new release or an "answer changed" entry in the server's change file, or the start's read
 * found it delivered). A waited-for episode is checked (automatic downloads on) or gets one Inbox line (off).
 * @param {{ anilistId: number, episode: number }} ep
 */
export async function onWaitedChange (ep) {
  if (!deps) return 'ignored'
  const entries = await listEntries() || []
  const stored = load()
  const entryOf = entries.find((e) => Number(e?.media?.id) === Number(ep.anilistId))
  // Nothing is done for a show the adult-content setting refuses: no check, no note.
  const waited = adultRefused(ep.anilistId, entryOf?.media) ? null : waitedFor(ep, { stored, entries, latestAired: latestAiredEpisode, taken, asked, airing, minEpisode: minAutoEpisode })
  // Asked for by hand ("Download when available"): downloaded like a Watching show's episode, with no list entry needed.
  const byHand = waited != null && asked(ep.anilistId) != null
  const key = waitingKey(ep.anilistId, ep.episode)
  // A copy exists now: the episode leaves the "no release" list whatever happens next.
  if (stored.none.includes(key)) save(withAnswer(load(), ep, false))
  // Heavy-backlog pause holds automatic list downloads until resumed (hand-asked / opened waits still proceed).
  const autoPaused = waited === 'list' && !byHand && isBacklogPaused()
  const result = await actOnChange(ep, {
    waited: autoPaused ? null : waited,
    // Checked only for a show AutoGrab can download for; a show on no list gets the Inbox line it was promised (waitPromise).
    autoGrab: waitPromise({ status: entryOf?.status || entryOf?.media?.mediaListEntry?.status || null, autoGrab: automaticDownloads(), asked: byHand }) === 'arrives',
    notified: stored.notified.includes(key),
    // An unwatched episode of a show on the list ('list') is not taken from here: the show is REPORTED to the automatic check,
    // which alone decides what a show gets by itself, in episode order, one per check (byItself.js). An episode the viewer
    // pointed at (its window opened with nothing in it, or the show asked for) is that one episode and is checked as before;
    // the show's stored data goes with it: an asked-for show may be on no list for the check to find it on.
    check: (e) => (waited === 'list' && !byHand && deps?.report
      ? deps.report(e)
      : deps?.check({ ...e, asked: byHand, media: byHand ? cache.getMedia(e.anilistId) : null })),
    notify: (e) => notifyCanDownload(e),
    delivers: deliversNow,
    markNotified: () => { const now = load(); if (!now.notified.includes(key)) save({ ...now, notified: [...now.notified, key] }) }
  })
  if (result !== 'ignored') {
    debug(result, key)
    refreshWaitingShows().catch(() => {})
  }
  return result
}

let catchingUp = null
const EXT_CATCHUP_COOLDOWN_MS = 15 * 60_000
const EXT_CATCHUP_MAX_PER_ROUND = 8
let extCatchUpTimer = null

/**
 * Check whether an installed `list(query)` extension is available to handle catch-up and
 * "Download when available" when no custom release index server is connected.
 */
async function extensionListAvailable () {
  if (typeof document === 'undefined') return false
  try {
    const { hasEnabledListExtension } = await import('@/modules/extensions/handler.js')
    return await hasEnabledListExtension()
  } catch {
    return false
  }
}

/**
 * `deliversNow` with an extension as the source: one search, listed as the release window lists it. True when it holds a release the
 * viewer can download; one nobody shares, in another language, or that may be another episode does not count. Null: no answer.
 * @param {{ anilistId: number, episode: number }} ep @param {any} [media] the list entry's show
 */
async function extensionDeliversNow (ep, media) {
  const [{ getExtensionListResults }, { rankExtensionList }] = await Promise.all([
    import('@/modules/extensions/handler.js'),
    import('@/modules/extensions/extensionList.js')
  ])
  const seasonal = getSeasonalSettings()
  const show = seasonal.perShow?.[ep.anilistId] || {}
  const title = load().episodes.find((e) => e.anilistId === ep.anilistId && e.title)?.title || ''
  const got = await getExtensionListResults({
    media: media?.id ? media : (cache.getMedia(ep.anilistId) || { id: ep.anilistId, title: { userPreferred: title } }),
    episode: ep.episode,
    resolution: seasonal.resolution || '',
    titleOverrides: show.titleOverrides || null,
    episodeNumbering: show.episodeNumbering || null,
    episodeOffset: show.episodeOffset ?? null
  })
  if (!got?.list) return null
  const view = rankExtensionList(got.list, { anilistId: ep.anilistId, episode: ep.episode, seasonal, app: appSettings.value, checks: got.scrapedChecks || {} })?.view
  return ['results', 'unmeasuredResults', 'usenetResults'].some((section) => view?.[section]?.some((row) => !nzbRowBlocked(row, seasonal.usenet)))
}

/**
 * Read each waited-for episode's own answer file once (no search) when a custom release index is connected,
 * or run paced extension-backed catch-up when a `list(query)` extension is enabled instead.
 * Runs at start, on offline -> online reconnect, on PC wake, and periodically in extension mode.
 * @param {{ force?: boolean }} [opts]
 */
export function catchUpWaiting ({ force = false } = {}) {
  if (catchingUp) return catchingUp
  catchingUp = (async () => {
    if (!deps) return 0
    const client = releaseIndexClient()
    const useExt = !client && await extensionListAvailable()
    if (!client && !useExt) return 0
    const listed = await listEntries()
    const entries = listed || []
    if (automaticDownloads()) {
      const settings = getSeasonalSettings()
      const autoStatuses = Array.isArray(settings.listStatuses) && settings.listStatuses.length ? settings.listStatuses : ['CURRENT', 'REPEATING']
      const autoEntries = entries.filter((e) => autoStatuses.includes(e?.status || e?.media?.mediaListEntry?.status))
      const backlog = await checkAndPauseBacklog(autoEntries, {
        taken: (id, ep) => passedOver(id, ep),
        settings,
        notify: async (info) => {
          const { notifyBacklogPaused } = await import('./notify.js')
          await notifyBacklogPaused(info)
        }
      })
      // With an extension nothing else looks for an episode that was promised a note: below, only what downloads by itself is held.
      if (backlog.paused && !useExt) {
        debug('catch-up paused: heavy backlog', backlog)
        return 0
      }
    }
    let stored = load()
    const now = Date.now()
    const episodes = await catchUpPastDeclined({ stored, entries, latestAired: latestAiredEpisode, taken, now, asked, airing, minEpisode: minAutoEpisode, askedShows: askedShows(getSeasonalSettings().perShow, (id) => cache.getMedia(id)) }, declined)
    let acted = 0

    if (useExt) {
      // Extension-backed catch-up (Release Matcher etc.): report airing Watching shows to `byItself`
      // so prior-day missed seasonal episodes are picked up even under `todayOnly: true`, and check
      // explicitly asked ("Download when available") / opened-empty-window episodes on a 15-min cooldown.
      const autoOn = automaticDownloads()
      const autoPaused = isBacklogPaused()
      let checkedCount = 0
      // The one looked for longest ago first: with more of them than one round takes, each still gets its turn.
      const readAt = (ep) => Number(stored.readAt?.[waitingKey(ep.anilistId, ep.episode)]) || 0
      for (const ep of [...episodes].sort((a, b) => readAt(a) - readAt(b))) {
        if (checkedCount >= EXT_CATCHUP_MAX_PER_ROUND) break
        const key = waitingKey(ep.anilistId, ep.episode)
        const lastRead = Number(stored.readAt?.[key]) || 0
        if (!force && lastRead > 0 && now - lastRead < EXT_CATCHUP_COOLDOWN_MS) continue
        const entryOf = entries.find((e) => Number(e?.media?.id) === Number(ep.anilistId))
        if (adultRefused(ep.anilistId, entryOf?.media)) continue
        const byHand = asked(ep.anilistId) != null
        const waited = waitedFor(ep, { stored, entries, latestAired: latestAiredEpisode, taken, asked, airing, minEpisode: minAutoEpisode })
        if (!waited) continue
        if (waited === 'list' && !byHand && (!autoOn || autoPaused)) continue
        // What the release window promised (`waitPromise`): a download by itself, or one Inbox line.
        const arrives = waitPromise({ status: entryOf?.status || entryOf?.media?.mediaListEntry?.status || null, autoGrab: autoOn, asked: byHand }) === 'arrives'
        if (arrives && !byHand && autoPaused) continue
        // No search when its line was sent already or could not be sent now, nor while the list, which says what was promised, is unread.
        if (!arrives && (!listed || stored.notified.includes(key) || !downloadNotesOn())) continue
        stored = load()
        save({ ...stored, readAt: { ...stored.readAt, [key]: now } })
        checkedCount++
        try {
          if (waited === 'list' && !byHand && deps?.report) {
            const res = await deps.report(ep)
            if (res !== 'ignored') acted++
          } else if (!arrives) {
            const res = await actOnChange(ep, {
              waited,
              autoGrab: false,
              notified: false,
              check: () => {},
              delivers: (e) => extensionDeliversNow(e, entryOf?.media),
              notify: (e) => notifyCanDownload(e),
              markNotified: () => { const s = load(); save({ ...s, notified: [...s.notified, key] }) }
            })
            if (res === 'notified') acted++
          } else {
            await deps.check({ ...ep, asked: byHand, media: byHand ? cache.getMedia(ep.anilistId) : null })
            acted++
          }
        } catch (e) {
          debug('extension catch-up episode failed', key, e)
        }
      }
      debug(`extension catch-up: ${checkedCount} checked, ${acted} acted on`)
      await refreshWaitingShows()
      return acted
    }

    for (const ep of episodes) {
      const target = { anilistId: ep.anilistId, nextEpisode: ep.episode }
      await client.peek(target)
      // A read the server refused as "too many requests", or one that failed: not an answer (waitingEpisodes.js `afterCatchUpRead`).
      const next = afterCatchUpRead(client.status?.(target))
      if (next === 'stop') { debug('the search service is busy: the rest is read at the next catch-up'); break }
      if (next === 'skip') continue
      const answer = client.answer(target)
      stored = withAnswer(load(), ep, !!answer && !answer.delivered)
      save({ ...stored, readAt: { ...stored.readAt, [waitingKey(ep.anilistId, ep.episode)]: now } })
      if (answer?.delivered && (await onWaitedChange(ep)) !== 'ignored') acted++
    }
    debug(`caught up: ${episodes.length} read, ${acted} acted on`)
    await refreshWaitingShows()
    return acted
  })().finally(() => { catchingUp = null })
  return catchingUp
}

/**
 * Called once by AutoGrab's client at start. `report`: tell the automatic check that something may be there for a show on the list.
 * @param {{ check: (ep: { anilistId: number, episode: number, asked?: boolean, media?: any }) => Promise<any>, report?: (ep: { anilistId: number, episode: number }) => Promise<any>, grabQueue: any }} d
 */
export function startWaitingForRelease (d) {
  if (deps) return
  deps = d
  // The grab record changes when a download starts or finishes: the drawer's rows follow it.
  d.grabQueue.subscribe(() => { refreshWaitingShows().catch(() => {}) })
  let wasOnline = null
  networkStatus.subscribe((value) => {
    const online = value !== 'offline'
    // The first call is the start itself; later, offline -> online.
    if (online && wasOnline !== true) setTimeout(() => { catchUpWaiting().catch((e) => debug('catch-up failed', e)) }, wasOnline === null ? 15_000 : 5_000)
    wasOnline = online
  })
  // Periodic extension catch-up (every 15 min) while online when no release-index event stream is connected,
  // so "Download when available" and prior-day missed seasonal episodes continue polling continuously.
  if (!extCatchUpTimer) {
    extCatchUpTimer = setInterval(() => {
      if (networkStatus.value === 'offline' || releaseIndexClient()) return
      catchUpWaiting().catch((e) => debug('periodic extension catch-up failed', e))
    }, EXT_CATCHUP_COOLDOWN_MS)
    extCatchUpTimer.unref?.()
  }
}
