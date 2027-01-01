/**
 * The built-in Usenet downloads of this page: one entry for each from the moment it is asked for until it is over, the ones that
 * wait for their turn too (the main process runs one at a time, electron/src/main/seasonal/turns.js). While an episode has an entry
 * here nothing else downloads it. An entry lives as long as the download does: when the page goes, the main process stops it.
 */
import { writable } from 'simple-store-svelte'
import { SEASONAL } from '@/modules/bridgeShiro.js'

/**
 * @typedef {{ id: string, anilistId: number, episode: number, title: string, waiting: boolean, percent: number | null, isStopped: boolean }} UsenetJob
 * `percent`: null until something has arrived
 */
/** @type {import('simple-store-svelte').Writable<UsenetJob[]>} */
export const usenetJobs = writable([])

/** @param {unknown} anilistId @param {unknown} episode @param {UsenetJob[]} [jobs] @returns {UsenetJob | null} */
export function usenetJobOf (anilistId, episode, jobs = usenetJobs.value) {
  return jobs.find((job) => job.anilistId === Number(anilistId) && job.episode === Number(episode)) || null
}

const change = (id, fields) => { usenetJobs.value = usenetJobs.value.map((job) => (job.id === id ? { ...job, ...fields } : job)) }

/** The viewer stops a download, also one that still waits. @param {string} id */
export function stopUsenetJob (id) {
  if (!usenetJobs.value.some((job) => job.id === id)) return
  change(id, { isStopped: true })
  SEASONAL.cancelNzbDirect(id)
}

/** Called with an episode whose post turned out unusable (remembered on its record), so that another copy is looked for (client.js). */
let onPostFailed = null
/** @param {(ep: { anilistId: number, episode: number }) => any} fn */
export function whenUsenetPostFails (fn) { onPostFailed = fn }
/** @param {{ anilistId: number, episode: number }} ep */
export async function usenetPostFailed (ep) { await onPostFailed?.(ep) }

/**
 * Take an episode for a built-in Usenet download. `run` downloads and resolves with the main process's result (it never throws);
 * the episode is free again after `close`.
 * @param {{ anilistId: number, episode: number, title?: string }} of
 */
export function openUsenetJob ({ anilistId, episode, title = '' }) {
  const id = `nzb-${Date.now()}-${Math.random().toString(36).slice(2)}`
  usenetJobs.value = [...usenetJobs.value, { id, anilistId: Number(anilistId), episode: Number(episode), title, waiting: false, percent: null, isStopped: false }]
  return {
    id,
    isStopped: () => !!usenetJobs.value.find((job) => job.id === id)?.isStopped,
    stop: () => stopUsenetJob(id),
    close: () => { usenetJobs.value = usenetJobs.value.filter((job) => job.id !== id) },
    /**
     * @param {Record<string, any>} opts `seasonal:downloadNzbDirect` options
     * @param {(p: { received: number, total: number, waiting?: boolean }) => void} [onProgress]
     */
    async run (opts, onProgress = () => {}) {
      let isOver = false
      const off = SEASONAL.onNzbProgress?.((p) => {
        if (isOver || p?.id !== id) return
        const percent = p.received > 0 && p.total > 0 ? Math.min(100, Math.floor((p.received / p.total) * 100)) : null
        const now = usenetJobs.value.find((job) => job.id === id)
        if (now && (now.percent !== percent || now.waiting !== !!p.waiting)) change(id, { percent, waiting: !!p.waiting })
        onProgress(p)
      })
      try {
        return await SEASONAL.downloadNzbDirect({ ...opts, id })
      } catch {
        return { ok: false, reason: 'connection' }
      } finally {
        isOver = true
        off?.()
      }
    }
  }
}

/**
 * A post the viewer handed to their Usenet app by hand, on the episode's record: automatic downloads then know that it is under way,
 * and hear from that app how it ended (nzbJobRetry.js). Marked `byHand`: the app never picks another one in its place at once. An
 * episode that has an automatic download keeps its record.
 * @param {{ media: any, episode: number, title?: string, job: { client: string, id: string, post: string } | null }} o `job`: null when that app gave no number, and nothing could be asked later
 * @returns {Promise<boolean>} whether it was recorded
 */
export async function recordHandedOver ({ media, episode, title = '', job }) {
  const anilistId = Number(media?.id)
  if (!job || !(anilistId > 0) || episode == null) return false
  const flags = await SEASONAL.ledgerFlags({ anilistId, episode })
  if (['queued', 'downloading', 'queued_nzb'].includes(flags?.grabStatus)) return false
  await SEASONAL.upsertGrab({
    anilistId,
    episode: Number(episode),
    status: 'queued_nzb',
    byHand: true,
    title,
    hash: undefined,
    group: undefined,
    link: undefined,
    beside: null,
    clockFrom: null,
    displayTitle: media.title?.userPreferred || media.title?.romaji || undefined,
    cover: media.coverImage?.extraLarge || media.coverImage?.large || undefined,
    detail: { cause: 'nzb_queued' },
    nzbJob: job,
    updatedAt: Date.now()
  })
  return true
}
