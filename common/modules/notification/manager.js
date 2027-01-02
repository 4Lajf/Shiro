import { sort, dedupe, upsert, splitLocalAndSystem, markAsRead, getFlags } from '@/modules/notification/util.js'
import { debounce, generateRandomHexCode } from '@/modules/util.js'
import { cache, caches, mediaCache } from '@/modules/cache.js'
import { derived, writable } from 'simple-store-svelte'
import { COMMON, ELECTRON } from '@/modules/bridge.js'
import { settings } from '@/modules/settings.js'
import { isHiddenByAdult, shownByAdult } from '@/modules/anime/adultContent.js'
import { plainNotice } from '@/modules/notification/plainNotice.js'
import { learnEpisodeZero } from '@/modules/anime/nextEpisode.js'

/** @type {import('simple-store-svelte').Writable<any[]>} */
export const localNotifications = writable((cache.getEntry(caches.NOTIFICATIONS, 'notifications') || []).map((n) => ({ ...n, uid: n.uid ?? generateRandomHexCode(8) })))
/** What the Inbox shows: not the notices of shows the Adult content setting hides. @type {import('simple-store-svelte').Readable<any[]>} */
export const inbox = derived([localNotifications, settings, mediaCache], ([notices, { adult }, held]) => shownByAdult(notices, adult, ({ id }) => held?.[id]))
/** @type {import('simple-store-svelte').Readable<number>} */
export const unreadCount = derived(inbox, _notifications => _notifications?.filter?.(notification => notification.read !== true)?.length)

const isOfHiddenShow = ({ id }) => isHiddenByAdult(mediaCache.value?.[id], settings.value.adult)

/** Debounced batch processor for queued notifications */
const debounceNotify = debounce(processNotifications, 15_000)
/** Debounced trigger for marking watched notifications as read */
const debounceMarkRead = debounce(markWatchedAsRead, 2_500)
mediaCache.subscribe(debounceMarkRead)
/**
 * Temporary buffer for incoming notifications before processing
 * @type {Object[]}
 */
const incomingNotifications = cache.getEntry(caches.NOTIFICATIONS, 'incomingNotifications') || []
// Left over from a run that closed before its 15 seconds were up: shown now, not with the next one that happens to come.
if (incomingNotifications.length) debounceNotify()
/** Whether the Inbox changed since it was last stored. */
let inboxChanged = false
function saveInbox() {
  if (!inboxChanged || !cache.notifications) return // not once the app's data is closed
  inboxChanged = false
  cache.setEntry(caches.NOTIFICATIONS, 'notifications', localNotifications.value)
}
/**
 * Debounced persistence and updates unread count.
 * Writes to cache and updates Electron badge count.
 */
const debounceAsBatch = debounce(() => {
  saveInbox()
  setTimeout(() => ELECTRON.setUnreadCount(unreadCount.value), 50).unref?.()
}, 1_500)
localNotifications.subscribe(() => {
  inboxChanged = true
  debounceAsBatch()
})
cache.onBeforeFlush?.(saveInbox) // closed within those 1.5 seconds, what is new or read would be lost

/** Marks watched notifications as read by checking media progress */
async function markWatchedAsRead() {
  const updates = []
  const unread = await Promise.all(localNotifications.value.filter((n) => !n.read).map((notification) => cache.requestMedia(notification.id).then((media) => ({ notification, media }))))
  await learnEpisodeZero(unread.map(({ media }) => media).filter((media) => media?.mediaListEntry?.progress > 0)) // its episodes are numbered one lower than the list counts
  for (const { notification, media } of unread) {
    if (getFlags(notification, media).completed) updates.push(`${notification.id}-${notification.episode}`)
  }
  if (updates.length > 0) {
    localNotifications.update((n) =>
      sort(n.map((existing) => {
        if (updates.includes(`${existing.id}-${existing.episode}`)) existing.read = true
        return existing
      })))
  }
}

/**
 * Processes queued notifications in a single batch.
 * Deduplicates incoming, applies local updates, and dispatches system notifications.
 */
function processNotifications() {
  if (!incomingNotifications.length) return
  const { localNotifications: local, systemNotifications } = splitLocalAndSystem(dedupe(incomingNotifications), localNotifications.value)
  for (const notification of local) localNotifications.update((n) => upsert(n, notification))
  saveInbox() // together with the emptied queue: stored apart, a close in between lost them from both
  systemNotifications.forEach((notification, i) => setTimeout(() => COMMON.notify(notification), 5 * (i + 1)).unref?.())
  cache.setEntry(caches.NOTIFICATIONS, 'incomingNotifications', [])
  incomingNotifications.length = 0
}

/**
 * Mark a notification as read based on media progress
 *
 * @param {{ id: number, episode: number, episodes: number }} media
 */
export const readNotification = (media) => localNotifications.update((n) => markAsRead(n, media))

/**
 * Queue a notification for batched processing
 *
 * @param {Object} notification Notification payload
 */
export function queueNotification(notification) {
  if (isOfHiddenShow(notification)) return
  incomingNotifications.push(plainNotice(notification))
  cache.setEntry(caches.NOTIFICATIONS, 'incomingNotifications', incomingNotifications)
  debounceNotify()
}

/**
 * Put one notification in the Inbox NOW, without the 15-second wait of the batch above (owner 2026-11-13, on the Inbox still
 * reading "No notifications yet" 15 seconds after a download finished; the notice of a finished download is ours:
 * seasonal/grab/notify.js). Everything queued with `queueNotification` keeps its wait and its grouping.
 *
 * @param {Object} notification Notification payload
 */
export function notifyAtOnce(notification) {
  if (isOfHiddenShow(notification)) return
  const { localNotifications: local, systemNotifications } = splitLocalAndSystem(dedupe([plainNotice(notification)]), localNotifications.value)
  for (const one of local) localNotifications.update((n) => upsert(n, one))
  systemNotifications.forEach((one, i) => setTimeout(() => COMMON.notify(one), 5 * (i + 1)).unref?.())
}

/** Clears all local and incoming notifications */
export function resetNotifications() {
  localNotifications.set([])
  incomingNotifications.length = 0
  return cache.resetNotifications()
}

ELECTRON.setUnreadCount(unreadCount.value)