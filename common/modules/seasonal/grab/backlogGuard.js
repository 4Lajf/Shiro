import { writable } from 'simple-store-svelte'
import { cache, caches } from '@/modules/cache.js'
import { SEASONAL } from '@/modules/bridgeShiru.js'
import { airingWindowState, latestAiredEpisode } from './airing.js'
import { isOnDisk } from './localDisk.js'
import { getHash } from '@/modules/anime/animehash.js'
import { libraryHasEpisode } from '@/modules/library/diskMap.js'
import {
  normalizeBacklogState,
  minAutoEpisodeFor,
  floorFor,
  pruneBacklogState,
  assessBacklog,
  applyHeavyBacklog,
  resumeLatestOnly
} from './behindBacklog.js'

const CACHE_KEY = 'autoGrabBacklog'

/** @returns {import('./behindBacklog.js').BacklogState} */
function load () {
  try {
    return normalizeBacklogState(cache.getEntry(caches.GENERAL, CACHE_KEY))
  } catch (_) {
    return normalizeBacklogState(null)
  }
}

/** @param {import('./behindBacklog.js').BacklogState} next */
function save (next) {
  const clean = normalizeBacklogState(next)
  try {
    cache.setEntry(caches.GENERAL, CACHE_KEY, clean)
  } catch (_) {}
  backlogPause.value = clean
  return clean
}

/** Reactive backlog-pause state shown in Home and the Downloads drawer. */
export const backlogPause = writable(load())

/** Current normalized backlog state. */
export function getBacklogState () {
  const cur = load()
  if (JSON.stringify(cur) !== JSON.stringify(backlogPause.value)) backlogPause.value = cur
  return cur
}

/** Whether unattended automatic downloads are currently paused due to a heavy backlog. */
export function isBacklogPaused () {
  return getBacklogState().paused === true
}

/** First episode an unattended check may consider for `anilistId`. */
export function minAutoEpisode (anilistId) {
  return minAutoEpisodeFor(getBacklogState(), anilistId)
}

/**
 * Build a set of `"anilistId:episode"` keys for torrents currently in the client that were staged for a target
 * (covers newly staged downloads that may not have an `animehash` file mapping yet).
 * @returns {Promise<Set<string>>}
 */
async function stagedEpisodeKeys () {
  const keys = new Set()
  try {
    const mod = await import('@/modules/torrent.js')
    const mem = mod.stagedTargetMemory
    if (!mem?.recall) return keys
    const pools = [
      mod.loadedTorrent?.value,
      ...(mod.stagingTorrents?.value || []),
      ...(mod.seedingTorrents?.value || []),
      ...(mod.completedTorrents?.value || [])
    ]
    for (const t of pools) {
      if (!t?.infoHash) continue
      const target = mem.recall(t.infoHash)
      if (target?.mediaId != null && target?.episode != null) {
        keys.add(`${Number(target.mediaId)}:${Number(target.episode)}`)
      }
    }
  } catch (_) {}
  return keys
}

/**
 * Inspect the user's airing list entries. Counts ONLY episodes that are aired, unwatched, AND not yet downloaded
 * (excluding files on disk / in Library, active/seeding/completed torrents, taken grab rows, and declined episodes)
 * so steadily accumulated downloaded episodes never trigger the guard.
 *
 * If genuinely heavily behind on undownloaded episodes, holds unattended automatic catch-up, sets per-show floors
 * so only the latest episode (and future ones) download automatically once continued, and notifies the user without
 * pausing already-active downloads.
 *
 * @param {Array<{ media?: any, progress?: number }>} entries
 * @param {{
 *   taken?: (anilistId: number, episode: number) => boolean,
 *   settings?: any,
 *   notify?: (info: { missingCount: number, showCount: number }) => Promise<any> | any
 * }} [opts]
 * @returns {Promise<{ paused: boolean, triggered: boolean, missingCount: number, showCount: number }>}
 */
export async function checkAndPauseBacklog (entries, { taken = () => false, settings = null, notify = null } = {}) {
  const airing = (media) => airingWindowState(media) !== 'closed'
  const pruned = pruneBacklogState(getBacklogState(), entries, { airing })
  if (pruned !== backlogPause.value) save(pruned)
  if (pruned.paused) {
    return { paused: true, triggered: false, missingCount: pruned.missingCount, showCount: pruned.showCount }
  }
  const perShow = settings?.perShow || {}
  const stagedKeys = await stagedEpisodeKeys()
  const hasVerifiedLocal = (id, ep) => {
    if (isOnDisk(id, ep) || libraryHasEpisode(id, ep)) return true
    const found = getHash(id, { episode: Number(ep), client: true, fileOnly: true, seasonalRuntimeVerifiedOnly: true }, false, true, true)
    return Array.isArray(found) && found.length > 0
  }
  const alreadyHave = (id, ep) => taken(id, ep) || stagedKeys.has(`${id}:${ep}`) || hasVerifiedLocal(id, ep)
  let assessment = assessBacklog(entries, {
    latestAired: latestAiredEpisode,
    airing,
    taken: alreadyHave,
    perShowDisabled: (id) => perShow[id]?.enabled === false,
    state: pruned
  })
  if (!assessment.heavilyBehind) {
    return { paused: false, triggered: false, missingCount: assessment.totalMissing, showCount: assessment.showsBehind }
  }
  // Before pausing, also exclude episodes declined/claimed in the main-process ledger (e.g. deleted by hand in Library),
  // so deliberately deleted episodes never count as an undownloaded backlog.
  if (typeof SEASONAL.ledgerFlags === 'function') {
    const ledgerExcluded = new Set()
    for (const show of assessment.behindShows) {
      const start = Math.max(show.progress + 1, floorFor(pruned, show.anilistId) + 1)
      for (let ep = start; ep <= show.latestAired; ep++) {
        if (alreadyHave(show.anilistId, ep)) continue
        try {
          const flags = await SEASONAL.ledgerFlags({ anilistId: show.anilistId, episode: ep })
          if (flags?.declined || flags?.claimedEpisode) ledgerExcluded.add(`${show.anilistId}:${ep}`)
        } catch (_) {}
      }
    }
    if (ledgerExcluded.size) {
      assessment = assessBacklog(entries, {
        latestAired: latestAiredEpisode,
        airing,
        taken: (id, ep) => alreadyHave(id, ep) || ledgerExcluded.has(`${id}:${ep}`),
        perShowDisabled: (id) => perShow[id]?.enabled === false,
        state: pruned
      })
      if (!assessment.heavilyBehind) {
        return { paused: false, triggered: false, missingCount: assessment.totalMissing, showCount: assessment.showsBehind }
      }
    }
  }
  const next = save(applyHeavyBacklog(pruned, assessment))
  try { await notify?.({ missingCount: next.missingCount, showCount: next.showCount }) } catch (_) {}
  return { paused: true, triggered: true, missingCount: next.missingCount, showCount: next.showCount }
}

/**
 * Resume automatic downloads in latest-only mode (keeps older backlog floors skipped for manual download).
 */
export function resumeBacklogLatestOnly () {
  return save(resumeLatestOnly(getBacklogState()))
}

/**
 * Reset backlog state (used by selftests).
 */
export function resetBacklogState () {
  return save(normalizeBacklogState(null))
}
