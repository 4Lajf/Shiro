/**
 * Renderer coordinator for Automatic LAN Library Sync (`SHIRO-LIBSYNC-V1`).
 *
 * Automatically broadcasts and receives ALL library state across Shiro devices on the same local network:
 * - Offline / local library entries (shows, status, episode progress, score, repeat, dates, custom lists, notes, deletions, clears)
 * - Per-episode playback timestamps in seconds/minutes (`animeEpisodeProgress`)
 * - Per-show progress resets (`animeEpisodeProgressResets`)
 * - "My calendar" watch schedules (`watchCalendar`)
 *
 * App settings are NEVER synced between devices.
 */
import { writable } from 'simple-store-svelte'
import { LAN_SYNC, ANDROID } from '@/modules/bridge.js'
import { SUPPORTS } from '@/modules/support.js'
import { settings } from '@/modules/settings.js'
import { localList } from '@/modules/localList/index.js'
import {
  getAllAnimeProgress,
  getAnimeProgressResets,
  mergeRemoteAnimeProgress,
  mergeRemoteAnimeProgressResets,
  onAnimeProgressSaved,
  onAnimeProgressReset
} from '@/modules/anime/animeprogress.js'
import {
  getWatchCalendarSnapshot,
  applyRemoteWatchCalendar,
  markWatchCalendarSynced,
  onWatchCalendarChange,
  clearSeenEpisodeRatiosForResets
} from '@/modules/seasonal/watchCalendar.js'
import {
  getLocalNotesSnapshot,
  applyRemoteLocalNotes,
  onLocalNotesChange
} from '@/modules/animeNotes.js'
import {
  sanitizeLibrarySyncPayload,
  sanitizeProgressEntry,
  filterMassDeleteLocalList,
  filterMassDeleteWatchCalendar,
  filterMassClearLocalNotes,
  filterMassProgressResets,
  diffWatchCalendarSnapshots,
  diffLocalNotesSnapshots
} from './protocol.js'
import Debug from 'debug'

const debug = Debug('ui:lan-sync')

export const lanSyncStatus = writable({
  supported: Boolean(LAN_SYNC.supported),
  enabled: settings.value?.lanLibrarySync === true,
  running: false,
  peers: /** @type {Array<{ deviceId: string, deviceName: string, deviceKind: string, ip: string, lastSeenAt: number }>} */ ([])
})

let initialized = false
let bgPaused = false

function getLanDeviceIdentity () {
  let id = ''
  try {
    id = localStorage.getItem('shiro-remote-device-id') || ''
    if (!id) {
      id = `dev-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`
      localStorage.setItem('shiro-remote-device-id', id)
    }
  } catch {
    id = `dev-shiro-${Date.now().toString(36)}`
  }
  const kind = SUPPORTS.isTV ? 'tv' : (SUPPORTS.isAndroid ? 'mobile' : 'desktop')
  const defaultName = kind === 'tv' ? 'Shiro TV' : (kind === 'mobile' ? 'Shiro Phone' : 'Shiro PC')
  const name = String(settings.value?.remoteServer?.deviceName || defaultName).trim().slice(0, 80)
  return { deviceId: id, deviceName: name, deviceKind: kind }
}

export function buildFullLibrarySnapshot () {
  let localListSnap = null
  try {
    const snap = localList.snapshot()
    const hasEntries = snap?.entries && Object.keys(snap.entries).length > 0
    const hasDeletes = snap?.deleted && Object.keys(snap.deleted).length > 0
    const hasCleared = Number(snap?.clearedAt) > 0
    if (hasEntries || hasDeletes || hasCleared) localListSnap = snap
  } catch {}
  let progress = []
  try {
    progress = getAllAnimeProgress().map(sanitizeProgressEntry).filter(Boolean)
  } catch {}
  let progressResets = {}
  try {
    progressResets = getAnimeProgressResets()
  } catch {}
  let watchCalendar = null
  try {
    watchCalendar = getWatchCalendarSnapshot()
  } catch {}
  let localNotes = null
  try {
    localNotes = getLocalNotesSnapshot()
  } catch {}
  return {
    localList: localListSnap,
    progress,
    progressResets,
    watchCalendar,
    localNotes
  }
}

/**
 * Compute a compact delta between two `localList.snapshot()` objects so single-show edits
 * fit inside a single UDP broadcast datagram.
 */
function diffLocalListSnapshots (prev, next) {
  const prevEntries = prev?.entries || {}
  const nextEntries = next?.entries || {}
  const prevDeleted = prev?.deleted || {}
  const nextDeleted = next?.deleted || {}
  const prevClearedAt = Number(prev?.clearedAt) || 0
  const nextClearedAt = Number(next?.clearedAt) || 0

  const changedEntries = {}
  for (const [id, entry] of Object.entries(nextEntries)) {
    const old = prevEntries[id]
    if (!old || JSON.stringify(old) !== JSON.stringify(entry)) {
      changedEntries[id] = entry
    }
  }
  const changedDeleted = {}
  for (const [id, ts] of Object.entries(nextDeleted)) {
    if ((Number(prevDeleted[id]) || 0) !== Number(ts)) {
      changedDeleted[id] = ts
    }
  }
  const clearedChanged = nextClearedAt > prevClearedAt
  const hasAny = Object.keys(changedEntries).length > 0 || Object.keys(changedDeleted).length > 0 || clearedChanged
  if (!hasAny) return null
  return {
    entries: changedEntries,
    deleted: changedDeleted,
    clearedAt: clearedChanged ? nextClearedAt : 0
  }
}

/**
 * Merge one payload from a peer, in this order: progress resets (also forgetting the calendar's seen playback shares
 * for those shows), the list, "My calendar", then playback progress.
 * @returns {boolean} whether anything here changed
 */
export function applyIncomingLanPayload (rawPayload) {
  const clean = sanitizeLibrarySyncPayload(rawPayload)
  if (!clean) return false
  let changed = false
  if (clean.progressResets && Object.keys(clean.progressResets).length > 0) {
    let newlyReset = null
    try {
      const prevResets = getAnimeProgressResets() || {}
      const fresh = filterMassProgressResets(clean.progressResets, prevResets)
      if (Object.keys(fresh).length > 0) newlyReset = fresh
    } catch {}
    if (newlyReset) {
      try {
        if (mergeRemoteAnimeProgressResets(newlyReset) > 0) changed = true
      } catch {}
      try {
        clearSeenEpisodeRatiosForResets(newlyReset)
      } catch {}
    }
  }
  if (clean.localList) {
    try {
      const guardedList = filterMassDeleteLocalList(localList.snapshot(), clean.localList)
      if (guardedList && localList.merge(guardedList)) changed = true
    } catch {}
  }
  if (clean.watchCalendar) {
    try {
      const guardedCal = filterMassDeleteWatchCalendar(getWatchCalendarSnapshot(), clean.watchCalendar)
      if (guardedCal && applyRemoteWatchCalendar(guardedCal)) changed = true
    } catch {}
  }
  if (clean.localNotes) {
    try {
      const guardedNotes = filterMassClearLocalNotes(getLocalNotesSnapshot(), clean.localNotes)
      if (guardedNotes && applyRemoteLocalNotes(guardedNotes)) changed = true
    } catch {}
  }
  if (Array.isArray(clean.progress) && clean.progress.length > 0) {
    try {
      // Tag unauthenticated LAN progress so resume works while Smart Storage Cleanup never deletes disk files from it (R9).
      const tagged = clean.progress.map((p) => ({ ...p, unauthenticatedLan: true }))
      if (mergeRemoteAnimeProgress(tagged) > 0) changed = true
    } catch {}
  }
  return changed
}

export async function triggerLanLibrarySync () {
  if (!LAN_SYNC.supported || settings.value?.lanLibrarySync !== true) return false
  await LAN_SYNC.syncSnapshot(buildFullLibrarySnapshot()).catch(() => {})
  return LAN_SYNC.triggerDiscovery().catch(() => false)
}

/**
 * Initialize automatic LAN Library Sync once at app startup (Electron desktop & Android/TV).
 */
export function initLanLibrarySync () {
  if (initialized) return
  initialized = true

  if (!LAN_SYNC.supported) {
    lanSyncStatus.set({ supported: false, enabled: false, running: false, peers: [] })
    return
  }

  let lastEnabled = null
  let lastLocalSnap = localList.snapshot()
  let lastWatchCalendarSnap = getWatchCalendarSnapshot()
  let lastLocalNotesSnap = getLocalNotesSnapshot()
  // While one of these waits, what was last sent stays as it is: taken anew for a change that arrives meanwhile, the viewer's own change
  // would count as sent and reach the other devices late.
  let listBroadcastTimer = null
  let calendarBroadcastTimer = null
  let notesBroadcastTimer = null
  let progressBroadcastTimer = null
  const pendingProgress = new Map()

  const applyServiceState = async (wantEnabled) => {
    const enabled = Boolean(wantEnabled) && !bgPaused
    const ident = getLanDeviceIdentity()
    if (enabled) {
      await LAN_SYNC.syncSnapshot(buildFullLibrarySnapshot()).catch(() => {})
    }
    const st = await LAN_SYNC.configure({
      enabled,
      deviceId: ident.deviceId,
      deviceName: ident.deviceName,
      deviceKind: ident.deviceKind
    }).catch(() => ({ running: false, peers: [] }))
    lanSyncStatus.set({
      supported: true,
      enabled: Boolean(wantEnabled),
      running: Boolean(st?.running),
      peers: Array.isArray(st?.peers) ? st.peers : []
    })
  }

  LAN_SYNC.onPeersChange((peers) => {
    lanSyncStatus.update((s) => ({ ...s, peers: Array.isArray(peers) ? peers : [] }))
  })

  LAN_SYNC.onRemoteUpdate((msg) => {
    if (!msg?.payload || settings.value?.lanLibrarySync !== true) return
    const changed = applyIncomingLanPayload(msg.payload)
    if (changed) {
      debug('Merged LAN library update from', msg?.peer?.deviceName || msg?.peer?.ip || 'peer')
      if (!listBroadcastTimer) lastLocalSnap = localList.snapshot()
      if (!calendarBroadcastTimer) lastWatchCalendarSnap = getWatchCalendarSnapshot()
      if (!notesBroadcastTimer) lastLocalNotesSnap = getLocalNotesSnapshot()
      LAN_SYNC.syncSnapshot(buildFullLibrarySnapshot()).catch(() => {})
    }
  })

  // Broadcast local library changes (shows added/removed, episode count, status, score, notes, dates, clear)
  localList.onChange?.(({ source }) => {
    if (source === 'shows') return // only how the list is drawn changed
    if (source !== 'local') {
      if (!listBroadcastTimer) lastLocalSnap = localList.snapshot()
      return
    }
    if (settings.value?.lanLibrarySync !== true) {
      lastLocalSnap = localList.snapshot()
      lastWatchCalendarSnap = getWatchCalendarSnapshot()
      return
    }
    if (listBroadcastTimer) clearTimeout(listBroadcastTimer)
    listBroadcastTimer = setTimeout(() => {
      listBroadcastTimer = null
      const currentSnap = localList.snapshot()
      const deltaList = diffLocalListSnapshots(lastLocalSnap, currentSnap)
      lastLocalSnap = currentSnap
      if (settings.value?.lanLibrarySync !== true || bgPaused) return
      LAN_SYNC.syncSnapshot(buildFullLibrarySnapshot()).catch(() => {})
      if (deltaList) {
        LAN_SYNC.broadcastDelta({ localList: deltaList, progress: [], progressResets: {} }).catch(() => {})
      }
    }, 250)
    listBroadcastTimer.unref?.()
  })

  // Broadcast "My calendar" changes made on this device (schedules added, edited, moved, skipped, removed, undone)
  onWatchCalendarChange(({ source }) => {
    if (source !== 'local') {
      if (!calendarBroadcastTimer) lastWatchCalendarSnap = getWatchCalendarSnapshot()
      return
    }
    if (settings.value?.lanLibrarySync !== true) {
      lastWatchCalendarSnap = getWatchCalendarSnapshot()
      return
    }
    if (calendarBroadcastTimer) clearTimeout(calendarBroadcastTimer)
    calendarBroadcastTimer = setTimeout(() => {
      calendarBroadcastTimer = null
      const currentSnap = getWatchCalendarSnapshot()
      const deltaCalendar = diffWatchCalendarSnapshots(lastWatchCalendarSnap, currentSnap)
      lastWatchCalendarSnap = currentSnap
      if (settings.value?.lanLibrarySync !== true || bgPaused) return
      // The full snapshot first, so a peer pulling over HTTP after this delta sees the same state.
      LAN_SYNC.syncSnapshot(buildFullLibrarySnapshot()).catch(() => {})
      if (deltaCalendar) {
        LAN_SYNC.broadcastDelta({ localList: null, progress: [], progressResets: {}, watchCalendar: deltaCalendar })
          .then(() => {
            if ((lanSyncStatus.value?.peers?.length || 0) > 0) markWatchCalendarSynced(currentSnap)
          })
          .catch(() => {})
      }
    }, 250)
    calendarBroadcastTimer.unref?.()
  })

  // Broadcast Shiro in-app anime notes (for both listed and unlisted shows)
  onLocalNotesChange(({ source }) => {
    if (source !== 'local') {
      if (!notesBroadcastTimer) lastLocalNotesSnap = getLocalNotesSnapshot()
      return
    }
    if (settings.value?.lanLibrarySync !== true) {
      lastLocalNotesSnap = getLocalNotesSnapshot()
      return
    }
    if (notesBroadcastTimer) clearTimeout(notesBroadcastTimer)
    notesBroadcastTimer = setTimeout(() => {
      notesBroadcastTimer = null
      const currentSnap = getLocalNotesSnapshot()
      const deltaNotes = diffLocalNotesSnapshots(lastLocalNotesSnap, currentSnap)
      lastLocalNotesSnap = currentSnap
      if (settings.value?.lanLibrarySync !== true || bgPaused) return
      LAN_SYNC.syncSnapshot(buildFullLibrarySnapshot()).catch(() => {})
      if (deltaNotes) {
        LAN_SYNC.broadcastDelta({ localList: null, progress: [], progressResets: {}, localNotes: deltaNotes }).catch(() => {})
      }
    }, 250)
    notesBroadcastTimer.unref?.()
  })

  // Broadcast per-episode playback timestamps (minutes/seconds) as you watch/pause/seek
  onAnimeProgressSaved((entry) => {
    if (settings.value?.lanLibrarySync !== true) return
    const clean = sanitizeProgressEntry(entry)
    if (!clean) return
    const key = clean.mediaId != null && clean.episode != null ? `id:${clean.mediaId}:${clean.episode}` : `name:${clean.name}`
    pendingProgress.set(key, clean)
    if (progressBroadcastTimer) clearTimeout(progressBroadcastTimer)
    progressBroadcastTimer = setTimeout(() => {
      progressBroadcastTimer = null
      if (!pendingProgress.size || settings.value?.lanLibrarySync !== true || bgPaused) {
        pendingProgress.clear()
        return
      }
      const batch = [...pendingProgress.values()]
      pendingProgress.clear()
      LAN_SYNC.syncSnapshot(buildFullLibrarySnapshot()).catch(() => {})
      LAN_SYNC.broadcastDelta({ localList: null, progress: batch, progressResets: {} }).catch(() => {})
    }, 1500)
    progressBroadcastTimer.unref?.()
  })

  // Broadcast per-show progress resets (e.g. starting a rewatch)
  onAnimeProgressReset(({ mediaId, resetAt }) => {
    if (settings.value?.lanLibrarySync !== true || bgPaused) return
    LAN_SYNC.syncSnapshot(buildFullLibrarySnapshot()).catch(() => {})
    LAN_SYNC.broadcastDelta({ localList: null, progress: [], progressResets: { [String(mediaId)]: resetAt } }).catch(() => {})
  })

  settings.subscribe((val) => {
    const enabled = val?.lanLibrarySync === true
    if (enabled === lastEnabled) return
    lastEnabled = enabled
    applyServiceState(enabled).catch(() => {})
  })

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('online', () => {
      if (settings.value?.lanLibrarySync === true && !bgPaused) {
        triggerLanLibrarySync().catch(() => {})
      }
    })
  }

  // Android battery hygiene: pause UDP/HTTP sockets in background, resume & re-sync on foreground.
  if (SUPPORTS.isAndroid && typeof ANDROID.onAppStateChange === 'function') {
    ANDROID.onAppStateChange((state) => {
      const active = typeof state === 'boolean' ? state : Boolean(state?.isActive)
      const wantEnabled = settings.value?.lanLibrarySync === true
      if (!active) {
        bgPaused = true
        applyServiceState(false).catch(() => {})
      } else if (bgPaused) {
        bgPaused = false
        applyServiceState(wantEnabled).catch(() => {})
      }
    })
  }
}
