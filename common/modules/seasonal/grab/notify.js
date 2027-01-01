/**
 * AutoGrab → Shiro notification bridge (grab complete / foreign-only miss).
 * Air reminders stay on stock animeschedule / Interface → releasesNotify.
 */
import { queueNotification, notifyAtOnce } from '@/modules/notification/manager.js'
import { cache } from '@/modules/cache.js'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { getSeasonalSettings } from '../settings.js'
import { inQuietHours } from './grabPrefs.js'
import { backlogNoticeWords } from './behindBacklog.js'
import { toast } from 'svelte-sonner'
import { enqueueCauseInfo } from './reasons.js'
import { usenetJobs, stopUsenetJob } from './usenetJobs.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:notify')

/** @type {Set<string>} */
const notifiedReady = new Set()
/** @type {Set<string>} */
const notifiedForeign = new Set()

/**
 * @param {number} anilistId
 * @returns {Promise<{ media: any, title: string, cover: string | undefined }>}
 */
async function mediaBits (anilistId, displayTitle, coverHint) {
  let media = cache.getMedia(anilistId)
  if (!media?.id) {
    try { media = await cache.requestMedia(anilistId) } catch (_) {}
  }
  const title = displayTitle
    || anilistClient.title(media)
    || media?.title?.userPreferred
    || `#${anilistId}`
  const cover = coverHint || media?.coverImage?.medium
  return { media, title, cover }
}

/**
 * Bound a notify-dedupe set so long sessions cannot grow without limit.
 * @param {Set<string>} set
 * @param {string} key
 */
function rememberNotifyKey (set, key) {
  if (set.has(key)) return false
  set.add(key)
  if (set.size > 400) {
    const drop = [...set].slice(0, 100)
    for (const k of drop) set.delete(k)
  }
  return true
}

/**
 * @param {import('./types.js').GrabEvent} ev
 * @param {{ force?: boolean, saved?: boolean }} [opts] `saved`: the episode is a file on disk the torrent engine does not hold
 */
export async function notifyGrabReady (ev, opts = {}) {
  if (!ev?.anilistId || ev.episode == null) return
  const settings = getSeasonalSettings()
  if (settings.grabNotify === false) return
  if (!opts.force && inQuietHours(Date.now(), settings.quietHours)) {
    debug('skip notify (quiet hours)', ev.anilistId, ev.episode)
    return
  }

  const key = `${ev.anilistId}:${ev.episode}:${ev.hash || ''}`
  if (!rememberNotifyKey(notifiedReady, key)) return

  const { media, title, cover } = await mediaBits(ev.anilistId, ev.displayTitle, ev.cover)
  // A file the torrent engine does not hold (a Usenet download, or the episode was in the Library already): played from disk
  // (savedEpisode.js), never fetched again. Its `link` is the post's address, which is no torrent.
  const saved = ev.reason === 'usenet_downloaded' || !!opts.saved
  const link = saved ? '' : (ev.link || (ev.hash ? `magnet:?xt=urn:btih:${ev.hash}` : ''))
  const watch = saved ? `shiro://anime/${ev.anilistId}?episode=${ev.episode}&saved=1` : link ? `shiro://torrent/${link}` : `shiro://anime/${ev.anilistId}`

  // In the Inbox at once (owner 2026-11-13): a finished download is there to be watched now, not after the batch's 15 seconds.
  notifyAtOnce({
    id: ev.anilistId,
    title,
    message: `Episode ${ev.episode} is ready to watch${ev.group ? ` · ${ev.group}` : ''}`,
    icon: cover,
    iconXL: media?.coverImage?.extraLarge || cover,
    heroImg: media?.bannerImage,
    episode: ev.episode,
    timestamp: Math.floor(Date.now() / 1000),
    format: media?.format,
    click_action: 'TORRENT',
    ...(saved ? { saved: true, ...(ev.detail?.path ? { savedPath: ev.detail.path } : {}) } : { hash: ev.hash, magnet: link }),
    button: [
      // `hash`: the release's fingerprint, kept by the main process with the button's one-time pass (ownLinks.js); the system never sees it.
      { text: 'Watch Now', activation: watch, ...(link && ev.hash ? { hash: ev.hash } : {}) },
      { text: 'View Anime', activation: `shiro://anime/${ev.anilistId}` }
    ],
    activation: {
      type: 'protocol',
      launch: `shiro://anime/${ev.anilistId}`
    }
  })
  debug('queued grab-ready notify', key)
}

/**
 * A built-in Usenet download the viewer asked for ("Download", Retry): while it runs, how far it is and a way to stop it. Not while
 * it waits for its turn, and not for one the app started by itself: the show's card has both.
 * @param {string} id usenetJobs.js @param {{ displayTitle?: string, nextEpisode: number }} target
 */
export function showUsenetJob (id, target) {
  const toastId = `usenet-${id}`
  const title = `${target.displayTitle || 'This show'} · Episode ${target.nextEpisode}`
  let shown = null
  let stop = () => {}
  let isOver = false
  stop = usenetJobs.subscribe((jobs) => {
    const job = jobs.find((one) => one.id === id)
    if (!job || job.isStopped) {
      isOver = true
      if (shown != null) toast.dismiss(toastId)
      stop()
      return
    }
    if (job.waiting || job.percent == null || job.percent === shown) return
    shown = job.percent
    toast.loading('Downloading from Usenet', { id: toastId, duration: Infinity, description: `${title} (${shown}%)`, action: { label: 'Cancel', onClick: () => stopUsenetJob(id) } })
  })
  if (isOver) stop()
}

/** Such a download did not finish: said on the card too, but the viewer who asked for it may be looking elsewhere. @param {{ displayTitle?: string, nextEpisode: number }} target @param {string} cause */
export function tellUsenetFailed (target, cause) {
  const { label, summary } = enqueueCauseInfo(cause)
  toast.error(`${target.displayTitle || 'This show'} · Episode ${target.nextEpisode}: ${label}`, { id: `usenet-failed-${cause}`, description: summary }) // a run of episodes that fails for one reason says it once
}

/** Whether a download note would be sent now: notes are on, and it is not quiet hours. */
export function downloadNotesOn () {
  const settings = getSeasonalSettings()
  return settings.grabNotify !== false && !inQuietHours(Date.now(), settings.quietHours)
}

/**
 * A waited-for episode can be downloaded now and automatic downloads are off (waitingForRelease.js): one Inbox line, once per
 * episode (the caller remembers it across restarts). False when nothing was sent (notes turned off, or quiet hours: the caller
 * tries again on the next change).
 * @param {{ anilistId: number, episode: number }} ev
 * @returns {Promise<boolean>}
 */
export async function notifyCanDownload (ev) {
  if (!ev?.anilistId || ev.episode == null || !downloadNotesOn()) return false
  const { media, title, cover } = await mediaBits(ev.anilistId)
  queueNotification({
    id: ev.anilistId,
    title,
    message: `Episode ${ev.episode} can be downloaded now`,
    icon: cover,
    iconXL: media?.coverImage?.extraLarge || cover,
    heroImg: media?.bannerImage,
    episode: ev.episode,
    timestamp: Math.floor(Date.now() / 1000),
    format: media?.format,
    click_action: 'TORRENT',
    button: [
      { text: 'Choose a download', activation: `shiro://search/${ev.anilistId}?episode=${ev.episode}` },
      { text: 'View Anime', activation: `shiro://anime/${ev.anilistId}` }
    ],
    activation: {
      type: 'protocol',
      launch: `shiro://anime/${ev.anilistId}`
    }
  })
  debug('queued can-download notify', ev.anilistId, ev.episode)
  return true
}

/**
 * AutoGrab found matching releases, but every one is non-English / RAW.
 *
 * Never downloads them — notifies once per episode so the miss is not silent, and the
 * user can open the modal's foreign fold and decide.
 *
 * @param {{
 *   anilistId: number,
 *   episode: number,
 *   displayTitle?: string,
 *   cover?: string,
 *   languageLabel?: string,
 *   sampleTitle?: string,
 *   count?: number
 * }} ev
 * @param {{ force?: boolean }} [opts]
 */
export async function notifyForeignOnly (ev, opts = {}) {
  if (!ev?.anilistId || ev.episode == null) return
  const settings = getSeasonalSettings()
  if (settings.grabNotify === false) return
  if (!opts.force && inQuietHours(Date.now(), settings.quietHours)) {
    debug('skip foreign notify (quiet hours)', ev.anilistId, ev.episode)
    return
  }

  const key = `${ev.anilistId}:${ev.episode}`
  if (!rememberNotifyKey(notifiedForeign, key)) return

  const { media, title, cover } = await mediaBits(ev.anilistId, ev.displayTitle, ev.cover)
  const n = Number(ev.count) > 1 ? Number(ev.count) : 1
  const found = n > 1 ? 'every download found' : 'the only download found'
  const why = ev.languageLabel ? `${found} is ${ev.languageLabel}` : `${found} has no English subtitles`
  queueNotification({
    id: ev.anilistId,
    title,
    message: `Episode ${ev.episode} was not downloaded: ${why}.`,
    icon: cover,
    iconXL: media?.coverImage?.extraLarge || cover,
    heroImg: media?.bannerImage,
    episode: ev.episode,
    timestamp: Math.floor(Date.now() / 1000),
    format: media?.format,
    click_action: 'TORRENT',
    button: [
      { text: 'Choose a download', activation: `shiro://search/${ev.anilistId}?episode=${ev.episode}` },
      { text: 'View Anime', activation: `shiro://anime/${ev.anilistId}` }
    ],
    activation: {
      type: 'protocol',
      launch: `shiro://search/${ev.anilistId}?episode=${ev.episode}`
    }
  })
  debug('queued foreign-only notify', key, ev.sampleTitle || '')
}

/**
 * Tell the user that automatic downloads were paused because they are heavily behind:
 * only the latest episodes will download automatically, and older ones can be downloaded manually.
 * Shown both as an immediate toast and in the Inbox.
 *
 * @param {{ missingCount?: number, showCount?: number }} info
 */
export async function notifyBacklogPaused ({ missingCount = 0, showCount = 0 } = {}) {
  const words = backlogNoticeWords({ missingCount, showCount })
  try {
    toast.warning(words.title, {
      description: words.message,
      duration: 15_000
    })
  } catch (_) {}
  try {
    notifyAtOnce({
      id: 0,
      title: words.title,
      message: words.message,
      timestamp: Math.floor(Date.now() / 1000),
      click_action: 'HOME',
      activation: {
        type: 'protocol',
        launch: 'shiro://home'
      }
    })
  } catch (e) {
    debug('backlog paused inbox notify failed', e)
  }
}
