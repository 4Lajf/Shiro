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

  // A connected download engine rewrites these lists with its own downloads (every second while something downloads, and once at
  // its start: torrent.js), which dropped the made-up ones a moment after the kit opened (the look of 23:07). While the kit is
  // open they are put back whenever an update drops them; the engine's own rows are kept as it sent them.
  const kept = [
    [stagingTorrents, [demoStagingTorrent, managerDownloading, managerPaused]],
    [seedingTorrents, [demoSeedingTorrent, managerSeeding]],
    [completedTorrents, [demoCompletedTorrent, demoIncompleteTorrent, managerIncomplete, managerCompleted]]
  ]
  let open = true
  const unsubscribes = kept.map(([store, demos]) => store.subscribe((list) => {
    if (demos.every((d) => (list || []).some((t) => t.infoHash === d.infoHash))) return
    queueMicrotask(() => { if (open) store.update((now) => mergeByHash(now || [], demos)) })
  }))

  grabQueue.update((list) => {
    const without = list.filter((ev) => !demoGrabEvents.some((d) => d.anilistId === ev.anilistId && d.episode === ev.episode))
    return [...demoGrabEvents, ...without]
  })

  localNotifications.update((list) => {
    const without = list.filter((n) => !String(n.uid || '').startsWith('showcase-'))
    return [...notificationList.map((n) => ({ ...n })), ...without]
  })

  return () => {
    open = false
    for (const unsubscribe of unsubscribes) unsubscribe()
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
