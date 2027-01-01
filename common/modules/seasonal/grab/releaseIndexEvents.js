/**
 * The release index's instant events: its `latest.json` (the newest 200, re-read every few minutes) of releases the index's
 * precomputed Shiro judgement matched to a new episode of an airing show, minutes after the upload. Each event becomes a lead for
 * its (AniList id, episode): the same row `releaseIndexSearch.js` makes of the index's answers (an untrusted Nyaa row).
 *
 * The file carries every show (the request names none, so the index learns nothing about what this user watches); the app keeps
 * the leads in memory for `LEAD_TTL_MS` and wakes AutoGrab for an event of a show on the user's list.
 *
 * With no URL, `connectReleaseIndexEvents` does nothing.
 */
import { addReleaseIndexCandidateSource } from './releaseIndexSearch.js'
import { removedRelease } from './removedRelease.js'
import { sukebeiIdOf } from './sukebei.js'
import { fileEpisode, listEpisode } from '../../anime/nextEpisode.js'

export const LEAD_TTL_MS = 3 * 24 * 3600 * 1000
const MAX_LEADS = 5000

/**
 * The lead an event carries, or null: a positive AniList id and episode, a 40-hex info hash, a Nyaa id and a name (what the
 * existence check, the `.torrent` link and the name stage read).
 * @param {any} event
 * @returns {{ anilistId: number, episode: number, row: { btih: string, name: string, size: number | null, nyaa: number | null, atId: number | null, uploaded: string | null } } | null}
 */
export function eventLead (event) {
  const anilistId = Number(event?.anilistId)
  const episode = Number(event?.episode)
  const r = event?.release
  const btih = String(r?.btih || '').trim().toLowerCase()
  const nyaa = Number(r?.nyaa)
  const atId = Number(r?.atId)
  const sukebei = sukebeiIdOf(r)
  const onNyaa = sukebei == null && Number.isSafeInteger(nyaa) && nyaa > 0
  const onTosho = Number.isSafeInteger(atId) && atId > 0
  const name = typeof r?.name === 'string' ? r.name.trim() : ''
  if (!Number.isSafeInteger(anilistId) || anilistId <= 0 || !Number.isSafeInteger(episode) || episode <= 0) return null
  // A release only Anime Tosho NEW lists names no nyaa id: its Anime Tosho id names it instead (`releaseIndexSearchRows`).
  if (!/^[a-f0-9]{40}$/.test(btih) || !(onNyaa || onTosho || sukebei != null) || !name) return null
  const size = Number(r?.size)
  const row = {
    btih,
    name,
    size: Number.isFinite(size) && size > 0 ? size : null,
    nyaa: onNyaa ? nyaa : null,
    // A Sukebei listing's own number (sukebei.js); a Nyaa or Anime Tosho entry has no such key.
    ...(sukebei != null ? { sukebei } : {}),
    atId: onTosho ? atId : null,
    uploaded: typeof r?.uploaded === 'string' ? r.uploaded : null
  }
  return { anilistId, episode, row }
}

/**
 * An "answer changed" entry (index branch claude/latest-answer-changed b7c51d5b: `{ id, at, kind: 'answer-changed', anilistId,
 * episode }`): an episode the server could not deliver that it now delivers. It names no release, so it is no lead; it only wakes
 * the episode (waitingForRelease.js). Null for anything else.
 * @param {any} event
 * @returns {{ anilistId: number, episode: number } | null}
 */
export function answerChanged (event) {
  if (event?.kind !== 'answer-changed') return null
  const anilistId = Number(event.anilistId)
  const episode = Number(event.episode)
  if (!Number.isSafeInteger(anilistId) || anilistId <= 0 || !Number.isSafeInteger(episode) || episode <= 0) return null
  return { anilistId, episode }
}

/**
 * Leads by (AniList id, episode), kept `ttlMs` and at most `max` (oldest dropped first).
 * @param {{ ttlMs?: number, max?: number, now?: () => number }} [o]
 */
export function createLeadStore ({ ttlMs = LEAD_TTL_MS, max = MAX_LEADS, now = Date.now } = {}) {
  /** @type {Map<string, { at: number, row: any }>} key `${anilistId}:${episode}:${btih}` */
  const leads = new Map()
  const prune = () => {
    const cutoff = now() - ttlMs
    for (const [k, v] of leads) if (v.at < cutoff) leads.delete(k)
    while (leads.size > max) leads.delete(leads.keys().next().value)
  }
  return {
    /** Add a lead; true when it is new. */
    add (lead) {
      if (!lead) return false
      const key = `${lead.anilistId}:${lead.episode}:${lead.row.btih}`
      if (leads.has(key)) return false
      leads.set(key, { at: now(), row: lead.row })
      prune()
      return true
    },
    /** The leads of a grab target's episode (`anilistId`, `nextEpisode`), as `releaseIndexSearch.js` rows. */
    rowsFor (target) {
      prune()
      const prefix = `${Number(target?.anilistId)}:${listEpisode(target?.nextEpisode, target?.anilistId)}:`
      const out = []
      for (const [k, v] of leads) if (k.startsWith(prefix)) out.push(v.row)
      return out
    },
    size: () => { prune(); return leads.size },
    /** Every lead kept, newest first: `{ anilistId, episode, served, row, at }`, `served` the index's own number (the home feed, releaseFeed.js). */
    recent () {
      prune()
      return [...leads].reverse().map(([k, v]) => {
        const [anilistId, episode] = k.split(':').map(Number)
        return { anilistId, episode: fileEpisode(episode, anilistId), served: episode, row: v.row, at: v.at }
      })
    }
  }
}

/**
 * The home feed's episodes (releaseFeed.js), newest upload first: one per (AniList id, episode), its newest release's name and upload time.
 * @param {Array<{ anilistId: number, episode: number, row: { name?: string, uploaded?: string | null }, at: number }>} leads
 * @returns {Array<{ anilistId: number, episode: number, name: string, date: Date }>}
 */
export function feedEpisodes (leads) {
  const byEpisode = new Map()
  for (const lead of Array.isArray(leads) ? leads : []) {
    const uploaded = Date.parse(String(lead?.row?.uploaded || ''))
    const at = Number.isFinite(uploaded) ? uploaded : Number(lead?.at) || 0
    const key = `${lead?.anilistId}:${lead?.episode}`
    const prior = byEpisode.get(key)
    if (!prior || at > prior.at) byEpisode.set(key, { anilistId: lead.anilistId, episode: lead.episode, ...(lead.served != null ? { served: lead.served } : {}), name: String(lead?.row?.name || ''), at })
  }
  return [...byEpisode.values()].sort((a, b) => b.at - a.at).map(({ at, ...rest }) => ({ ...rest, date: new Date(at) }))
}

const sleep = (ms, signal) => new Promise((resolve) => {
  const t = setTimeout(resolve, ms)
  signal?.addEventListener('abort', () => { clearTimeout(t); resolve(undefined) }, { once: true })
})

/** How long one read of `latest.json` may take, its content included: one that never ends would be the last of the session. */
const READ_LIMIT_MS = 60_000

/**
 * Re-read the index's `latest.json` (`{ lastId, events: [{ id, ... }] }`, ids rising by one) every `intervalMs` and hand each event
 * newer than the last one seen to `onEvent`, oldest first. The first read hands over the whole backlog.
 * @param {{ url: string, fetch?: typeof fetch, onEvent: (e: any) => void, intervalMs?: number, readLimitMs?: number, lastId?: number | null }} o
 */
export function pollReleaseIndexLatest ({ url, fetch: fetchImpl = globalThis.fetch, onEvent, intervalMs = 3 * 60000, readLimitMs = READ_LIMIT_MS, lastId = null }) {
  const controller = new AbortController()
  let last = lastId
  let closed = false
  const loop = (async () => {
    for (;;) {
      if (closed) break
      const read = new AbortController()
      const stop = () => read.abort()
      const timer = setTimeout(stop, readLimitMs)
      controller.signal.addEventListener('abort', stop, { once: true })
      try {
        const res = await fetchImpl(url, { headers: { accept: 'application/json' }, signal: read.signal })
        if (res.ok) {
          const body = await res.json()
          // The server's own last number is below ours: it counts from the start again (its record was rebuilt). Ours would
          // hide every entry until theirs passed it, so the file is read as at a start.
          if (Number.isSafeInteger(body?.lastId) && last != null && body.lastId < last) last = null
          const events = (Array.isArray(body?.events) ? body.events : [])
            .filter((e) => Number.isSafeInteger(e?.id) && (last == null || e.id > last))
            .sort((a, b) => a.id - b.id)
          for (const e of events) {
            last = e.id
            try { onEvent(e) } catch { /* a consumer's failure never ends the polling */ }
          }
          if (Number.isSafeInteger(body?.lastId) && (last == null || body.lastId > last)) last = body.lastId
        }
      } catch {
        if (closed) break
      } finally {
        clearTimeout(timer)
        controller.signal.removeEventListener('abort', stop)
      }
      await sleep(intervalMs, controller.signal)
    }
  })()
  return { lastEventId: () => last, done: loop, close () { closed = true; controller.abort() } }
}

/**
 * Connect the index's events to AutoGrab: every event's lead joins the release-index search rows of its (AniList id, episode), and
 * `wake({ anilistId, episode })` (the index's own number of the episode: anime/nextEpisode.js) is called once per new lead, and `wake({ anilistId, episode, kind: 'answer-changed' })` once per
 * "answer changed" entry, at most once per `wakeGapMs` per show and episode (the caller checks whether the episode is wanted and
 * asks AutoGrab to look at it now, or notes it in the Inbox). Returns `{ close, store }`; without a URL nothing
 * is connected.
 * @param {{ url?: string | null, fetch?: typeof fetch, wake?: (t: { anilistId: number, episode: number }) => any, store?: ReturnType<typeof createLeadStore>,
 *   wakeGapMs?: number, now?: () => number, intervalMs?: number, readLimitMs?: number }} o `url` is the index's `latest.json`, re-read every `intervalMs`
 */
export function connectReleaseIndexEvents ({ url = null, fetch: fetchImpl, wake = () => {}, removed = () => {}, store = createLeadStore(), wakeGapMs = 60000, now = Date.now, intervalMs, readLimitMs } = {}) {
  if (!url) return { close () {}, store, connected: false }
  const removeSource = addReleaseIndexCandidateSource((target) => store.rowsFor(target))
  const woke = new Map()
  /** @param {number} anilistId @param {number} episode @param {string} [kind] */
  const wakeOnce = (anilistId, episode, kind) => {
    const key = `${anilistId}:${episode}`
    if (now() - (woke.get(key) || -Infinity) < wakeGapMs) return
    woke.set(key, now())
    Promise.resolve().then(() => wake(kind ? { anilistId, episode, kind } : { anilistId, episode })).catch(() => {})
  }
  /** @param {any} event */
  const onEvent = (event) => {
    // A release its site removed (or found again): handed on as it is, never a lead (removedRelease.js).
    const gone = removedRelease(event)
    if (gone) return void Promise.resolve().then(() => removed(gone)).catch(() => {})
    const changed = answerChanged(event)
    if (changed) return wakeOnce(changed.anilistId, changed.episode, 'answer-changed')
    const lead = eventLead(event)
    if (!store.add(lead)) return
    wakeOnce(lead.anilistId, lead.episode)
  }
  const sub = pollReleaseIndexLatest({ url, fetch: fetchImpl, onEvent, intervalMs, readLimitMs })
  return { close () { sub.close(); removeSource() }, store, connected: true, subscription: sub }
}
