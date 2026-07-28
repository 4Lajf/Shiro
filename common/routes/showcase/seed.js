import { mediaCache } from '@/modules/cache.js'
import { loadedTorrent, stagingTorrents, seedingTorrents, completedTorrents } from '@/modules/torrent.js'
import { grabQueue } from '@/modules/seasonal/grab/client.js'
import { localNotifications } from '@/modules/notification/manager.js'
import {
  allMedia,
  libraryCardOffline,
  demoGrabEvents,
  demoStagingTorrent,
  demoSeedingTorrent,
  demoCompletedTorrent,
  demoIncompleteTorrent,
  demoLoadedTorrent,
  managerDownloading,
  managerSeeding,
  managerPaused,
  managerIncomplete,
  managerCompleted,
  notificationList,
  DEMO_HASH
} from './fixtures.js'

const DEMO_HASHES = new Set([
  ...Object.values(DEMO_HASH),
  managerDownloading.infoHash,
  managerSeeding.infoHash,
  managerPaused.infoHash,
  managerIncomplete.infoHash,
  managerCompleted.infoHash
])

/**
 * Seed mediaCache + temporary demo torrent / grab / notification entries.
 * Returns a cleanup function that removes only showcase-owned demo data.
 */
export function seedShowcaseData () {
  const mediaIds = new Set([
    ...allMedia.map((m) => m.id),
    libraryCardOffline.media.id
  ])

  if (mediaCache) {
    mediaCache.update((cache) => {
      const next = { ...cache }
      for (const m of allMedia) next[m.id] = m
      next[libraryCardOffline.media.id] = libraryCardOffline.media
      return next
    })
  }

  const prevLoaded = loadedTorrent.value
  const seededLoaded = !prevLoaded?.infoHash || DEMO_HASHES.has(prevLoaded.infoHash)
  if (seededLoaded) loadedTorrent.set({ ...demoLoadedTorrent })

  stagingTorrents.update((list) => mergeByHash(list, [demoStagingTorrent, managerDownloading, managerPaused]))
  seedingTorrents.update((list) => mergeByHash(list, [demoSeedingTorrent, managerSeeding]))
  completedTorrents.update((list) => mergeByHash(list, [demoCompletedTorrent, demoIncompleteTorrent, managerIncomplete, managerCompleted]))

  grabQueue.update((list) => {
    const without = list.filter((ev) => !demoGrabEvents.some((d) => d.anilistId === ev.anilistId && d.episode === ev.episode))
    return [...demoGrabEvents, ...without]
  })

  localNotifications.update((list) => {
    const without = list.filter((n) => !String(n.uid || '').startsWith('showcase-'))
    return [...notificationList.map((n) => ({ ...n })), ...without]
  })

  return () => {
    if (seededLoaded) loadedTorrent.set(prevLoaded && !DEMO_HASHES.has(prevLoaded.infoHash) ? prevLoaded : {})

    stagingTorrents.update((list) => list.filter((t) => !DEMO_HASHES.has(t.infoHash)))
    seedingTorrents.update((list) => list.filter((t) => !DEMO_HASHES.has(t.infoHash)))
    completedTorrents.update((list) => list.filter((t) => !DEMO_HASHES.has(t.infoHash)))

    grabQueue.update((list) => list.filter((ev) => !demoGrabEvents.some((d) => d.anilistId === ev.anilistId && d.episode === ev.episode)))
    localNotifications.update((list) => list.filter((n) => !String(n.uid || '').startsWith('showcase-')))

    if (mediaCache) {
      mediaCache.update((cache) => {
        const next = { ...cache }
        for (const id of mediaIds) delete next[id]
        return next
      })
    }
  }
}

/**
 * @param {Array<{ infoHash: string }>} list
 * @param {Array<{ infoHash: string }>} demos
 */
function mergeByHash (list, demos) {
  const filtered = list.filter((t) => !demos.some((d) => d.infoHash === t.infoHash))
  return [...demos, ...filtered]
}
