import { isValidNumber, matchPhrase, matchKeys, generateRandomHexCode } from '@/modules/util.js'
import Helper from '@/modules/providers/helper.js'
import { settings } from '@/modules/settings.js'
import { cache } from '@/modules/cache.js'
import { listEpisode } from '@/modules/anime/nextEpisode.js'

/**
 * The episodes watched once a notice's episode is, as the list counts them. Every kind of notice names the show's own number: a release
 * its file's, the schedule's feeds and delays a prologue as 0 (sections.js counts them so too). A `season` notice is about all of them.
 * @param {Object} notification @param {number | null | undefined} episodes how many the show has
 */
const countOf = (notification, episodes) => isValidNumber(notification.season) ? episodes : listEpisode(notification.episode, notification.id)

const SYSTEM_KEYS = ['id', 'title', 'message', 'timestamp', 'icon', 'iconXL', 'heroImg', 'button', 'activation']

/**
 * Sorts notifications by unread before read, then by timestamp descending,
 * with episode ordering as a tiebreaker for the same series
 *
 * @param {Object[]} array
 * @returns {Object[]}
 */
export function sort(array) {
  return array.sort((a, b) => {
    const timeDiff = (b.timestamp || 0) - (a.timestamp || 0)
    if (timeDiff !== 0) return timeDiff
    const aEpisode = isValidNumber(a.episode) && a.episode >= 0 ? a.episode : null
    const bEpisode = isValidNumber(b.episode) && b.episode >= 0 ? b.episode : null
    const aSeason = isValidNumber(a.season) && a.season >= 0 ? a.season : 0
    const bSeason = isValidNumber(b.season) && b.season >= 0 ? b.season : 0
    if (a.id === b.id
      && aEpisode !== null && bEpisode !== null
      && aSeason === bSeason) {
      return bEpisode - aEpisode
    }
    return 0
  }).sort((a, b) => {
    if (!a.read && b.read) return -1
    if (a.read && !b.read) return 1
    return 0
  })
}

/**
 * Filters a notifications array by a search string, matching on title or any of the media title variants / synonyms.
 *
 * @param {Object[]} notifications
 * @param {string} searchText
 * @returns {Object[]}
 */
export function filter(notifications, searchText) {
  if (!searchText?.length) return notifications
  return (notifications.filter(({ id, title }) =>
      matchPhrase(searchText, title, .4, false, true)
      || matchKeys(cache.getMedia(id), searchText, ['title.userPreferred', 'title.english', 'title.romaji', 'title.native', 'synonyms'], .4))
    || [])
}

/**
 * Deduplicates a batch of incoming notifications,
 * preferring torrent entries when there is a conflict for the same id/episode/dub key
 *
 * @param {Object[]} notifications
 * @returns {Object[]}
 */
export function dedupe(notifications) {
  const map = new Map()
  for (const notification of notifications) {
    const key = `${notification.id}-${notification.episode}-${notification.dub}`
    const existing = map.get(key)
    if (!existing || (notification.click_action === 'TORRENT' && existing.click_action !== 'TORRENT')) {
      map.set(key, notification)
    }
  }
  return Array.from(map.values())
}

/**
 * Checks whether two notifications share the same release.
 *
 * @param {Object} a First notification
 * @param {Object} b Second notification
 * @returns {boolean}
 */
function matchesRelease(a, b) {
  return a.id === b.id && a.dub === b.dub &&
    ((a.episode === b.episode && (a.season || 0) === (b.season || 0)) ||
      (a.format === 'MOVIE' && b.format === 'MOVIE'))
}

/** Whether a notification brings its download along. "Was not downloaded" and "can be downloaded now" (seasonal/grab/notify.js) do not. */
const bringsDownload = (n) => !!n.saved || n.magnet !== undefined

/**
 * Whether a notification takes the place of an older one: the episode is there now, which was not downloaded or only could be.
 *
 * @param {Object} notification The new notification
 * @param {Object} older One that is there already
 * @returns {boolean}
 */
function outdates(notification, older) {
  return older.click_action === 'TORRENT' && bringsDownload(notification) && !bringsDownload(older) && matchesRelease(older, notification)
}

/**
 * Returns a new notifications array with notification merged in according
 * to rules for delayed overrides, torrent deduping, and auto-read handling
 *
 * @param {Object[]} existing
 * @param {Object} notification
 * @returns {Object[]}
 */
export function upsert(existing, notification) {
  // Remove conflicting delayed/non-delayed entries
  const filterDelayed = existing.filter((n) => {
    if (outdates(notification, n)) return false
    if (notification.delayed) return !(n.id === notification.id && n.episode === notification.episode && n.dub === true && n.click_action === 'PLAY') // If the new notification is delayed, remove all matching notifications
    else return !(n.id === notification.id && n.episode === notification.episode && n.delayed === true) // If the new notification is not delayed, remove any existing delayed notifications
  })
  // Skip if a torrent notification already covers this episode (prevents duplicate notifications)
  const hasTorrent = filterDelayed.some((n) => n.click_action === 'TORRENT' && matchesRelease(n, notification))
  if (hasTorrent) return filterDelayed
  const filtered = filterDelayed.filter(
    (n) =>
      n.id !== notification.id ||
      n.episode !== notification.episode ||
      n.dub !== notification.dub ||
      n.click_action === 'TORRENT'
  )
  // Auto-mark as read if the user has already watched this episode
  const cachedMedia = cache.getMedia(notification?.id)
  if (isValidNumber(notification.episode) && (cachedMedia?.mediaListEntry?.status === 'COMPLETED' || (cachedMedia?.mediaListEntry?.progress || -1) >= countOf(notification, cachedMedia?.episodes))) {
    notification.read = true
  }
  if (!notification.uid) notification.uid = generateRandomHexCode(8)
  return sort([notification, ...filtered])
}

/**
 * Mark notifications as read based on media progress
 *
 * @param {Object[]} notifications
 * @param {{ id: number, episode: number, episodes?: number }} media `episode`: how many are watched, as the list counts
 * @returns {Object[]}
 */
export function markAsRead(notifications, media) {
  return notifications.map((existing) => {
    if (existing.id === media.id && (media.episode >= listEpisode(existing.episode, existing.id) || (isValidNumber(existing.season) && media.episode >= media.episodes))) {
      existing.read = true
    }
    return existing
  })
}

/**
 * Split into local (full) and system (trimmed, max 20 to prevent flooding the system)
 *
 * @param {Object[]} notifications
 * @param {Object[]} [existing=[]]
 * @returns {{ localNotifications: Object[], systemNotifications: Object[] }}
 */
export function splitLocalAndSystem(notifications, existing = []) {
  const localNotifications = []
  const systemNotifications = []
  for (const notification of notifications) {
    const { button, activation, ...localDetails } = notification
    localNotifications.push(localDetails)
    if (settings.value.systemNotify && (button?.length || activation)) {
      if (notification.click_action !== 'VIEW' && isValidNumber(notification.id) &&
        (isValidNumber(notification.episode) || notification.format === 'MOVIE') &&
        existing.some((n) => n.click_action !== 'VIEW' && matchesRelease(n, notification) && !outdates(notification, n))) continue

      const systemDetails = {}
      for (const key of SYSTEM_KEYS) {
        if (key in notification) systemDetails[key] = notification[key]
      }
      systemNotifications.push(systemDetails)
    }
  }
  return {
    localNotifications,
    systemNotifications: sort(systemNotifications).slice(0, 20)
  }
}

/**
 * Returns a set of boolean status flags for a notification
 *
 * @param {Object} notification
 * @param {import('@/modules/providers/anilist/al.d.ts').Media} media
 * @returns {{ delayed: boolean, announcement: boolean, repeating: boolean, notWatching: boolean, behind: boolean, completed: boolean }}
 */
export function getFlags(notification, media) {
  const delayed = notification.delayed
  const announcement = notification.click_action === 'VIEW' && !delayed
  const repeating = media?.mediaListEntry?.status === 'REPEATING'
  const notWatching =
    !announcement && !delayed
    && (!media?.mediaListEntry?.progress || (media?.mediaListEntry?.progress === 0 && (media?.mediaListEntry?.status !== 'CURRENT' || !repeating) && media?.mediaListEntry?.status !== 'COMPLETED'))
  const behind =
    Helper.hasList() && !announcement && !delayed
    && isValidNumber(notification.episode) && listEpisode(notification.episode, notification.id) - 1 >= 1 && media?.mediaListEntry?.status !== 'COMPLETED'
    && (media?.mediaListEntry?.progress || -1) < countOf(notification, media?.episodes) - 1
  const completed =
    !announcement && !delayed && !notWatching && !behind && isValidNumber(notification.episode)
    && (media?.mediaListEntry?.status === 'COMPLETED' || media?.mediaListEntry?.progress >= countOf(notification, media?.episodes))
  return { delayed, announcement, repeating, notWatching, behind, completed }
}