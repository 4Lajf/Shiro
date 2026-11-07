/**
 * The release history of an airing show's recent episodes, for the poster's "later than usual" banner (delayNoticeCore.js
 * `lateSubNoticeFrom`): each episode's file on the release index (`/anime/anilist/{id}/{ep}.json`, `answer.arrivals`: when its releases
 * first appeared, per group, and when the index judged it). The newest aired episode and the six before it, read at most every 30
 * minutes per show, four at a time; nothing while the index is not connected.
 */
import { writable } from 'simple-store-svelte'
import { releaseIndexConnectedBase } from '@/modules/seasonal/grab/releaseIndexClient.js'
import Debug from 'debug'
const debug = Debug('ui:lateSubs')

const REFRESH = 30 * 60 * 1000
const HISTORY = 7

/** @type {import('simple-store-svelte').Writable<Record<number, Array<{ episode: number, airedAt: number, arrivals: any }>>>} */
export const arrivalsByMedia = writable({})

const asked = new Map()
const queue = []
let running = 0

/** The aired episodes to read: the newest aired and the six before it, with their AniList air times (ms). */
export function episodesToRead (media, now = Date.now()) {
  const nodes = (media?.airingSchedule?.nodes || []).map((n) => ({ episode: Number(n.episode), airedAt: Number(n.airingAt) * 1000 }))
    .filter((n) => Number.isFinite(n.episode) && Number.isFinite(n.airedAt) && n.airedAt <= now)
    .sort((a, b) => a.episode - b.episode)
  return nodes.slice(-HISTORY)
}

/** Read a show's recent episode files (an airing show with AniList air times; the index connected). */
export function requestArrivals (media) {
  const base = releaseIndexConnectedBase()
  if (!base || !media?.id || !(media.status === 'RELEASING' || media.nextAiringEpisode)) return
  const last = asked.get(media.id)
  if (last && Date.now() - last < REFRESH) return
  const eps = episodesToRead(media)
  if (eps.length < 2) return
  asked.set(media.id, Date.now())
  queue.push({ base, id: media.id, eps })
  pump()
}

function pump () {
  while (running < 4 && queue.length) {
    const job = queue.shift()
    running++
    readShow(job).finally(() => { running--; pump() })
  }
}

async function readShow ({ base, id, eps }) {
  const out = []
  for (const e of eps) {
    try {
      const res = await fetch(`${base}/anime/anilist/${id}/${e.episode}.json`, { headers: { accept: 'application/json' } })
      // Not judged (404) or unreadable: unknown, never "nothing yet".
      const body = res.ok ? await res.json() : null
      out.push({ ...e, arrivals: body?.answer?.arrivals ?? null })
    } catch (error) {
      debug('episode file unavailable', id, e.episode, error)
      out.push({ ...e, arrivals: null })
    }
  }
  arrivalsByMedia.value = { ...arrivalsByMedia.value, [id]: out }
}
