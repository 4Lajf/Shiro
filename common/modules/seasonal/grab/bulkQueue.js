/**
 * Persistent, cancellable bulk download queue for multi-episode runs ("Download entire anime",
 * "Download missing episodes", "Download remaining").
 *
 * Unlike an in-memory `for` loop, pending episodes and the locked release group survive app close/crash:
 * on restart, unfinished jobs automatically resume queueing where they left off, and the Downloads
 * drawer shows live progress with a 1-click "Cancel remaining" button.
 */
import { writable } from 'simple-store-svelte'
import { cache } from '@/modules/cache.js'
import { COMMON } from '@/modules/bridge.js'
import { settings as appSettings } from '@/modules/settings.js'
import { getSeasonalSettings } from '../settings.js'
import { shiruSourceEnabled } from '@/modules/extensions/shiruSource.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:bulkQueue')
const STORAGE_KEY = 'shiru.bulkDownloadQueue'

/**
 * @typedef {{
 *   id: string,
 *   anilistId: number,
 *   displayTitle: string,
 *   cover: string,
 *   episodes: number[],
 *   remaining: number[],
 *   total: number,
 *   done: number,
 *   enqueued: number,
 *   lockedGroup: string,
 *   sizeOverride: string | null,
 *   startedAt: number
 * }} BulkDownloadJob
 */

/** @type {import('simple-store-svelte').Writable<BulkDownloadJob[]>} */
export const bulkDownloadJobs = writable([])

/** @type {Map<string, AbortController>} */
const controllers = new Map()
let runnerPromise = null

function loadStored () {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) || '[]')
    if (!Array.isArray(raw)) return []
    return raw.filter((j) => j && typeof j.id === 'string' && Number(j.anilistId) > 0 && Array.isArray(j.remaining) && j.remaining.length > 0)
  } catch {
    return []
  }
}

function saveStored (jobs) {
  const clean = (Array.isArray(jobs) ? jobs : []).filter((j) => j && Array.isArray(j.remaining) && j.remaining.length > 0)
  bulkDownloadJobs.value = clean
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(clean))
  } catch {}
}

/**
 * Gather real disk space, active queued bytes on that same drive, target folder, and source readiness
 * so the confirmation modal can show accurate free space and storage warnings before queueing.
 */
export async function gatherDownloadContext () {
  const seasonal = getSeasonalSettings()
  const seasonalPath = String(seasonal.downloadPath || '').trim()
  const appPath = String(appSettings.value?.torrentPathNew || '').trim()
  const targetFolder = seasonalPath || appPath || ''

  let diskSpace = null
  try {
    diskSpace = await COMMON.diskSpaceFor?.(targetFolder)
  } catch {}
  if (!diskSpace) {
    try {
      const drives = await COMMON.diskSpace?.()
      if (Array.isArray(drives) && drives.length) {
        const lower = targetFolder.toLowerCase()
        const match = (lower && drives.find((d) => lower.startsWith(String(d.drive || '').toLowerCase()))) || drives[0]
        if (match) diskSpace = { drive: match.drive, path: targetFolder || match.roots?.[0] || match.drive, free: match.free, total: match.total, isTemp: !targetFolder }
      }
    } catch {}
  }

  let queuedBytes = 0
  try {
    const { stagingTorrents } = await import('@/modules/torrent.js')
    const driveLower = String(diskSpace?.drive || '').toLowerCase()
    for (const t of stagingTorrents.value || []) {
      if (!t || t.paused) continue
      const tPath = String(t.folder || t.path || targetFolder || '').toLowerCase()
      if (driveLower && tPath && !tPath.startsWith(driveLower)) continue
      const size = Number(t.size) || 0
      const progress = Math.min(1, Math.max(0, Number(t.progress) || 0))
      if (size > 0 && progress < 1) queuedBytes += Math.round(size * (1 - progress))
    }
  } catch {}

  let hasReleaseSource = shiruSourceEnabled()
  if (!hasReleaseSource && typeof document !== 'undefined') {
    try {
      const { hasEnabledListExtension } = await import('@/modules/extensions/handler.js')
      hasReleaseSource = await hasEnabledListExtension()
    } catch {}
  }

  return {
    targetFolder: diskSpace?.path || targetFolder,
    diskSpace,
    queuedBytes,
    hasReleaseSource,
    sizeBand: seasonal.autoGrabSize ?? 'standard',
    resolution: seasonal.resolution || '1080'
  }
}

/**
 * Enqueue a persistent, cancellable multi-episode job for a show and run it immediately.
 * Survives app restart if interrupted mid-queue.
 *
 * @param {{
 *   anilistId: number,
 *   episodes: number[],
 *   media?: any,
 *   displayTitle?: string,
 *   cover?: string,
 *   preferredGroup?: string,
 *   sizeOverride?: string | null
 * }} opts
 * @returns {Promise<{ ok: boolean, cancelled: boolean, enqueued: number, group: string, episodes: number[], picker?: any }>}
 */
export async function startBulkDownloadJob ({ anilistId, episodes, media = null, displayTitle = '', cover = '', preferredGroup = '', sizeOverride = null } = {}) {
  const idNum = Number(anilistId)
  const cleanEps = [...new Set((Array.isArray(episodes) ? episodes : []).map(Number).filter((n) => Number.isFinite(n) && n >= 1))].sort((a, b) => a - b)
  if (!idNum || !cleanEps.length) {
    return { ok: false, cancelled: false, enqueued: 0, group: '', episodes: [] }
  }
  const resolvedMedia = media?.id ? media : cache.getMedia(idNum)
  const job = {
    id: `${idNum}:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
    anilistId: idNum,
    displayTitle: displayTitle || resolvedMedia?.title?.userPreferred || resolvedMedia?.title?.romaji || `#${idNum}`,
    cover: cover || resolvedMedia?.coverImage?.large || resolvedMedia?.coverImage?.medium || '',
    episodes: cleanEps,
    remaining: [...cleanEps],
    total: cleanEps.length,
    done: 0,
    enqueued: 0,
    lockedGroup: String(preferredGroup || '').trim(),
    sizeOverride: sizeOverride != null ? String(sizeOverride) : null,
    startedAt: Date.now()
  }
  const existing = loadStored().filter((j) => j.anilistId !== idNum)
  saveStored([...existing, job])
  return runJob(job.id, resolvedMedia)
}

/** Cancel a running or queued bulk download job (already-staged torrents continue unless removed in Downloads). */
export function cancelBulkDownloadJob (jobId) {
  const ctrl = controllers.get(jobId)
  if (ctrl) ctrl.abort()
  const next = loadStored().filter((j) => j.id !== jobId)
  saveStored(next)
}

/** Resume any unfinished bulk download jobs persisted from an earlier session. */
export function resumePendingBulkJobs () {
  const pending = loadStored()
  bulkDownloadJobs.value = pending
  if (!pending.length) return
  debug(`Resuming ${pending.length} unfinished bulk download job(s) from previous session`)
  for (const job of pending) {
    runJob(job.id, cache.getMedia(job.anilistId) || null).catch((e) => debug('resumed bulk job failed', job.id, e))
  }
}

async function runJob (jobId, mediaHint = null) {
  const controller = new AbortController()
  controllers.set(jobId, controller)
  const execute = async () => {
    const { grabShow } = await import('./client.js')
    let firstPicker = null
    let enqueued = 0
    let lockedGroup = ''
    let allEpisodes = []
    try {
      while (!controller.signal.aborted) {
        const jobs = loadStored()
        const idx = jobs.findIndex((j) => j.id === jobId)
        if (idx < 0) break
        const job = jobs[idx]
        allEpisodes = job.episodes
        lockedGroup = job.lockedGroup || lockedGroup
        if (!job.remaining.length) {
          saveStored(jobs.filter((j) => j.id !== jobId))
          break
        }
        const episode = job.remaining[0]
        const remaining = [...job.remaining]
        const media = mediaHint?.id ? mediaHint : (cache.getMedia(job.anilistId) || null)
        const res = await grabShow({
          anilistId: job.anilistId,
          episode,
          preferredGroup: job.lockedGroup,
          strictGroup: !!job.lockedGroup,
          sizeOverride: job.sizeOverride,
          wantedEpisodes: remaining.length > 1 ? remaining : null,
          media
        })
        if (controller.signal.aborted) break

        if (!job.lockedGroup && res?.group) {
          job.lockedGroup = String(res.group)
          lockedGroup = job.lockedGroup
        }
        const covered = Number(res?.episodesCovered) || 0
        const batchCoveredAll = !!(res?.ok && res.enqueued > 0 && res.batch === true && covered >= remaining.length)
        if (res?.ok && (res.enqueued > 0 || res.matched > 0)) {
          const gain = batchCoveredAll ? remaining.length : 1
          job.enqueued += gain
          enqueued = job.enqueued
        } else if (!firstPicker && res?.picker) {
          firstPicker = res.picker
        }

        if (batchCoveredAll) {
          job.done = job.total
          job.remaining = []
        } else {
          job.done = Math.min(job.total, job.done + 1)
          job.remaining = job.remaining.slice(1)
        }

        const latest = loadStored()
        const nextJobs = job.remaining.length
          ? latest.map((j) => (j.id === jobId ? job : j))
          : latest.filter((j) => j.id !== jobId)
        saveStored(nextJobs)
      }
    } finally {
      controllers.delete(jobId)
    }
    return {
      ok: enqueued > 0,
      cancelled: controller.signal.aborted,
      enqueued,
      group: lockedGroup,
      episodes: allEpisodes,
      ...(firstPicker ? { picker: firstPicker } : {})
    }
  }
  const chained = (runnerPromise || Promise.resolve()).then(execute, execute)
  runnerPromise = chained.then(() => {}, () => {})
  return chained
}
