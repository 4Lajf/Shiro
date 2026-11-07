/**
 * Syoboi Calendar programmes for the airing Japanese shows on the seasonal page (delayNoticeCore.js `breakNoticeFrom`: the broadcast
 * breaks AniList missed). AniList ids map to Syoboi title ids through the arm list (github.com/kawaiioverflow/arm, AniList ↔ MAL ↔
 * Annict ↔ Syoboi; measured 2026-11-07: 9 of 10 break shows mapped), kept a week. Programmes come from the main process
 * (`COMMON.syoboiPrograms`), one request for every poster shown, at most every 3 hours per show.
 */
import { writable } from 'simple-store-svelte'
import { COMMON } from '@/modules/bridge.js'
import Debug from 'debug'
const debug = Debug('ui:syoboi')

const ARM_URL = 'https://raw.githubusercontent.com/kawaiioverflow/arm/master/arm.json'
const ARM_KEY = 'shiru.syoboi.arm'
const WEEK = 7 * 24 * 60 * 60 * 1000
const REFRESH = 3 * 60 * 60 * 1000
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

/** @type {import('simple-store-svelte').Writable<Record<number, Array<{ tid: number, chId: number, st: number, count: number | null, comment: string }>>>} */
export const syoboiByMedia = writable({})

let armPromise = null
/** AniList id → Syoboi title id. Read from the browser's storage when under a week old, else downloaded. */
function armMap () {
  if (armPromise) return armPromise
  armPromise = (async () => {
    try {
      const saved = JSON.parse(localStorage.getItem(ARM_KEY) || 'null')
      if (saved?.at && Date.now() - saved.at < WEEK && saved.map) return saved.map
    } catch {}
    try {
      const res = await fetch(ARM_URL)
      if (!res.ok) throw new Error(`arm ${res.status}`)
      const map = {}
      for (const row of await res.json()) if (row?.anilist_id && row?.syobocal_tid) map[row.anilist_id] = row.syobocal_tid
      try { localStorage.setItem(ARM_KEY, JSON.stringify({ at: Date.now(), map })) } catch {}
      return map
    } catch (error) {
      debug('arm list unavailable', error)
      armPromise = null
      return {}
    }
  })()
  return armPromise
}

const asked = new Map()
const pending = new Set()
let timer = null

/** Whether a show can have Syoboi programmes: Japanese and airing. */
const wanted = (media) => !!media?.id && media.countryOfOrigin === 'JP' && (media.status === 'RELEASING' || !!media.nextAiringEpisode)

/** Ask for a show's programmes (batched with the other posters shown within a second). */
export function requestSyoboi (media) {
  if (!wanted(media)) return
  const last = asked.get(media.id)
  if (last && Date.now() - last < REFRESH) return
  asked.set(media.id, Date.now())
  pending.add(media.id)
  clearTimeout(timer)
  timer = setTimeout(flush, 1000)
}

async function flush () {
  const ids = [...pending]
  pending.clear()
  if (!ids.length) return
  const map = await armMap()
  const byTid = new Map()
  for (const id of ids) if (map[id]) byTid.set(Number(map[id]), [...(byTid.get(Number(map[id])) || []), id])
  if (!byTid.size) return
  // The window starts on the hour, so the main process's 3-hour cache answers repeat asks with the same url.
  const now = Math.floor(Date.now() / HOUR) * HOUR
  let programs = null
  try {
    programs = await COMMON.syoboiPrograms?.([...byTid.keys()], now - 21 * DAY, now + 16 * DAY)
  } catch (error) {
    debug('programmes unavailable', error)
  }
  if (!Array.isArray(programs)) {
    // Not asked again for 30 minutes after a failure: Syoboi blocks an address for hours when asked too often (2026-11-07: 429 with
    // retry-after 55,417 s after ~200 requests in an hour). The main process also honours its retry-after.
    for (const id of ids) asked.set(id, Date.now() - REFRESH + 30 * 60 * 1000)
    return
  }
  const next = { ...syoboiByMedia.value }
  for (const [tid, mediaIds] of byTid) {
    const own = programs.filter((p) => p.tid === tid)
    for (const id of mediaIds) next[id] = own
  }
  syoboiByMedia.value = next
}
