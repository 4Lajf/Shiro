/**
 * The app's side of the list kept on this device while signed out (owner 2026-11-13, R344: "should work the same way like the user
 * was signed in"). `localClient` answers the
 * calls the app makes of a list site's client (`userLists`, `getUserLists`, `entry`, `delete`), so `Helper.getClient()` hands it
 * out when no account is signed in; `hasList()` is what a screen asks when it means "the viewer has a list" rather than "the viewer
 * has an account" (signed in: the account's; signed out: this device's).
 *
 * Signing in never deletes it: while signed in the account's client is used and this one is left as it was; after signing out it is
 * there again. Kept in this install's own storage (`shiro.localList`).
 *
 * Signed out the app words scores on 10, as for MyAnimeList (`Helper.isAniAuth()` is false): they are kept as AniList's raw score on
 * 100. A delete without an AniList id names the show by its MyAnimeList id (Scoring.svelte): found through the app's show data.
 */
import { cache, mediaCache } from '@/modules/cache.js'
import { isAuthorized } from '@/modules/settings.js'
import { sortMalList } from '@/modules/providers/malListSort.js'
import { createLocalList, MAL_STATUS } from './localList.js'
import { askBeforeSignIn as ask, NOT_SAVED_TITLE, NOT_SAVED_TEXT } from './words.js'
import { toast } from 'svelte-sonner'

const KEY = 'shiro.localList'
let isToldNotSaved = false

// One key, written whole or not at all, and by the app's one window only: an app that stops in the middle leaves the list from before.
export const localList = createLocalList({
  load: () => JSON.parse(globalThis.localStorage?.getItem(KEY) || 'null'),
  save: (state) => globalThis.localStorage?.setItem(KEY, JSON.stringify(state)),
  onSaveFailed: () => {
    if (isToldNotSaved) return
    isToldNotSaved = true
    toast.error(NOT_SAVED_TITLE, { description: NOT_SAVED_TEXT, duration: 60_000, always: true })
  }
})

const mediaOf = (id) => mediaCache?.value?.[id] || null

/** Extract compact display metadata from a cached AniList media object so synced peers can render shows even offline. */
export function extractMediaMeta (media) {
  if (!media || typeof media !== 'object') return null
  const out = {}
  if (Number(media.idMal) > 0) out.idMal = Number(media.idMal)
  if (media.title && typeof media.title === 'object') {
    out.title = {
      ...(media.title.userPreferred ? { userPreferred: media.title.userPreferred } : {}),
      ...(media.title.romaji ? { romaji: media.title.romaji } : {}),
      ...(media.title.english ? { english: media.title.english } : {}),
      ...(media.title.native ? { native: media.title.native } : {})
    }
  }
  if (media.coverImage && typeof media.coverImage === 'object') {
    out.coverImage = {
      ...(media.coverImage.extraLarge ? { extraLarge: media.coverImage.extraLarge } : {}),
      ...(media.coverImage.medium ? { medium: media.coverImage.medium } : {}),
      ...(media.coverImage.color ? { color: media.coverImage.color } : {})
    }
  }
  if (Number(media.episodes) > 0) out.episodes = Number(media.episodes)
  if (Number(media.duration) > 0) out.duration = Number(media.duration)
  if (typeof media.format === 'string' && media.format) out.format = media.format
  if (typeof media.status === 'string' && media.status) out.status = media.status
  return Object.keys(out).length ? out : null
}

/** Build a fallback AniList-shaped media object from a localList entry when offline or before AniList hydration finishes. */
export function buildFallbackMediaFromEntry (entry) {
  const id = Number(entry?.mediaId ?? entry?.id)
  if (!Number.isInteger(id) || id <= 0) return null
  const meta = entry?.meta || {}
  const fallbackTitle = meta.title?.userPreferred || meta.title?.english || meta.title?.romaji || `Anime #${id}`
  return {
    id,
    idMal: meta.idMal || null,
    title: {
      userPreferred: meta.title?.userPreferred || fallbackTitle,
      romaji: meta.title?.romaji || fallbackTitle,
      english: meta.title?.english || null,
      native: meta.title?.native || null
    },
    coverImage: {
      extraLarge: meta.coverImage?.extraLarge || meta.coverImage?.medium || null,
      medium: meta.coverImage?.medium || meta.coverImage?.extraLarge || null,
      color: meta.coverImage?.color || null
    },
    episodes: meta.episodes || null,
    duration: meta.duration || null,
    format: meta.format || null,
    status: meta.status || null,
    mediaListEntry: {
      ...entry,
      customLists: (entry.customLists || []).map((name) => ({ name, enabled: true }))
    }
  }
}

/**
 * The lists as MyAnimeList's client answers them (`{ data: { MediaList: [{ node }] } }`): signed out, the app reads lists the way it
 * does for a MyAnimeList account (`Helper.isAniAuth()` is false), and finds each show's AniList entry by its MyAnimeList id
 * (malAniListIds.js). `anilist_id`: the show's own id, which the list kept here always has; one MyAnimeList does not have carries no
 * `id` and is found by that (helper.js `getPaginatedMediaList`).
 */
const malDate = (d) => [d.year, d.month, d.day].filter(Boolean).map((n) => String(n).padStart(2, '0')).join('-')
/** @param {string} [sort] one of MyAnimeList's or the app's own orders (malListSort.js); last changed first without one */
const answer = (sort) => Promise.resolve({
  data: {
    MediaList: sortMalList(localList.entries()
      .map((e) => ({ e, media: mediaOf(e.mediaId) || buildFallbackMediaFromEntry(e) }))
      .filter(({ media }) => media)
      .sort((a, b) => b.e.updatedAt - a.e.updatedAt)
      .map(({ e, media }) => {
        const format = String(media.format || '').trim().toUpperCase()
        const malMediaType = format === 'TV_SHORT' ? 'tv' : (format ? format.toLowerCase() : 'tv')
        const durationSec = Number(media.duration) > 0
          ? Number(media.duration) * 60
          : (format === 'TV_SHORT' ? 600 : 1440)
        const malStatus = media.status === 'RELEASING'
          ? 'currently_airing'
          : (media.status === 'NOT_YET_RELEASED' ? 'not_yet_aired' : (media.status === 'FINISHED' ? 'finished_airing' : ''))
        return {
          node: {
            ...(Number(media.idMal) > 0 ? { id: Number(media.idMal) } : {}),
            anilist_id: Number(e.mediaId),
            title: media.title?.userPreferred || media.title?.romaji || '',
            alternative_titles: { en: media.title?.english || '', ja: media.title?.native || '', romaji: media.title?.romaji || '' },
            num_episodes: media.episodes || 0,
            media_type: malMediaType,
            average_episode_duration: durationSec,
            ...(malStatus ? { status: malStatus } : {}),
            ...(media.season && media.seasonYear ? { start_season: { season: String(media.season).toLowerCase(), year: Number(media.seasonYear) } } : {}),
            my_list_status: {
              status: MAL_STATUS[e.status] || 'watching',
              is_rewatching: e.status === 'REPEATING',
              num_episodes_watched: e.progress || 0,
              num_times_rewatched: e.repeat || 0,
              ...(e.startedAt?.year ? { start_date: malDate(e.startedAt) } : {}),
              ...(e.completedAt?.year ? { finish_date: malDate(e.completedAt) } : {}),
              score: e.score || 0,
              ...(e.notes !== undefined ? { comments: e.notes } : {}),
              updated_at: new Date(e.updatedAt * 1000).toISOString()
            }
          }
        }
      }), sort)
  }
})
const anilistIdOf = (v) => {
  const id = Number(v?.idAni ?? v?.id)
  if (Number.isInteger(id) && id > 0) return id
  const mal = Number(v?.idMal)
  if (!Number.isInteger(mal) || mal <= 0) return null
  const found = localList.entries().find((e) => Number((mediaOf(e.mediaId) || e.meta)?.idMal) === mal)
  return found ? found.mediaId : null
}

/** Listeners subscribed to `localClient.userLists`, notified whenever the local list mutates. */
const listSubscribers = new Set()
localList.onChange?.(() => {
  if (!listSubscribers.size) return
  const next = answer()
  for (const fn of listSubscribers) { try { fn(next) } catch {} }
})

/** Answers as a list site's client does (the calls `Helper` makes of `getClient()`). */
export const localClient = {
  // Read afresh each time (the show data may load after this module); subscribers are notified on mutations.
  userLists: {
    get value () { return answer() },
    set value (_) {},
    subscribe (fn) {
      fn(answer())
      listSubscribers.add(fn)
      return () => { listSubscribers.delete(fn) }
    }
  },
  /** The lists in MyAnimeList's shape (above), in the order asked for. */
  getUserLists ({ sort } = {}) {
    return answer(sort)
  },
  /** @param {{ id: number, score?: number } & Record<string, any>} variables the app's, score on 10 */
  async entry (variables) {
    const meta = variables?.meta || extractMediaMeta(mediaOf(variables?.id))
    const res = localList.entry({
      ...variables,
      score: variables?.score != null ? Number(variables.score) * 10 : undefined,
      ...(meta ? { meta } : {})
    })
    const saved = res?.data?.SaveMediaListEntry
    if (saved && !isAuthorized() && variables?.id != null) {
      const id = Number(variables.id)
      mediaCache?.update?.((cur) => {
        const existing = cur?.[id]
        if (!existing) return cur
        const prevEntry = existing.mediaListEntry
        const nextEntry = saved.notes === undefined && prevEntry?.notes !== undefined
          ? { ...saved, notes: prevEntry.notes }
          : saved
        return { ...cur, [id]: { ...existing, mediaListEntry: nextEntry } }
      })
    }
    return res
  },
  /** @param {{ id?: number, idAni?: number, idMal?: number }} variables */
  async delete (variables) {
    const idAni = anilistIdOf(variables)
    const res = localList.delete({ idAni })
    if (res?.data?.DeleteMediaListEntry?.deleted && !isAuthorized() && idAni != null) {
      mediaCache?.update?.((cur) => {
        const existing = cur?.[idAni]
        if (!existing?.mediaListEntry) return cur
        return { ...cur, [idAni]: { ...existing, mediaListEntry: undefined } }
      })
    }
    return res
  }
}

/**
 * Keeps shows of a list file with one save, and marks the ones the app holds.
 * @param {any[]} list each as `localList.entry` takes it @returns {boolean} false: none of them could be saved
 */
export function keepImported (list) {
  const kept = localList.entryAll(list)
  if (!kept) return false
  if (!isAuthorized()) {
    mediaCache?.update?.((cur) => {
      const next = { ...cur }
      for (const entry of kept) if (next[entry.mediaId]) next[entry.mediaId] = { ...next[entry.mediaId], mediaListEntry: { ...entry, customLists: entry.customLists.map((name) => ({ name, enabled: true })) } }
      return next
    })
  }
  return true
}

/**
 * Build a `mediaListEntry`-shaped object for a show from `shiro.localList` when signed out.
 * Used as a cold-`mediaCache` fallback so imported/synced local entries are never overwritten on playback or edit.
 * @param {number | string} mediaId
 */
export function localMediaListEntry (mediaId) {
  if (isAuthorized()) return null
  const e = localList.get(mediaId)
  if (!e) return null
  const score = Number(e.score) || 0
  return {
    id: e.mediaId,
    status: e.status,
    progress: e.progress || 0,
    score,
    scoreRaw: score > 0 ? Math.round(score * 10) : 0,
    repeat: e.repeat || 0,
    ...(e.startedAt ? { startedAt: e.startedAt } : {}),
    ...(e.completedAt ? { completedAt: e.completedAt } : {}),
    ...(e.notes !== undefined ? { notes: e.notes } : {}),
    customLists: (e.customLists || []).map((name) => ({ name, enabled: true }))
  }
}

/**
 * After the list was deleted (here or on another device) the shows it held are named nowhere: signed out, a show the app still marks
 * but the list does not hold is one of them, also when something was added since.
 * @param {Record<string, any>} medias @param {{ entries?: Record<string, any>, clearedAt?: number }} snap
 */
function withoutClearedEntries (medias, snap) {
  if (!(snap?.clearedAt > 0)) return medias
  let next = medias
  for (const [idStr, existing] of Object.entries(medias)) {
    if (!existing?.mediaListEntry || snap.entries?.[idStr]) continue
    if (next === medias) next = { ...medias }
    next[idStr] = { ...existing, mediaListEntry: undefined }
  }
  return next
}

/**
 * At a start signed out: the list can have changed while an account was signed in (a list file, another device), and the shows then
 * still carry the older copy. The newer of the two is shown; a show taken off the list since is marked no more.
 */
function hydrateMediaCacheFromLocalList () {
  if (isAuthorized()) return
  const snap = localList.snapshot?.()
  const entriesById = snap?.entries || {}
  const deletedById = snap?.deleted || {}
  const changedAt = (media) => Number(media.mediaListEntry?.updatedAt) || 0
  if (snap?.clearedAt > 0) mediaCache?.update?.((cur) => (cur && typeof cur === 'object' ? withoutClearedEntries(cur, snap) : cur))
  if (!Object.keys(entriesById).length && !Object.keys(deletedById).length) return
  mediaCache?.update?.((cur) => {
    if (!cur || typeof cur !== 'object') return cur
    let changed = false
    let next = cur
    for (const idStr of Object.keys(entriesById)) {
      const existing = cur[idStr]
      if (!existing || changedAt(existing) > (Number(entriesById[idStr].updatedAt) || 0)) continue
      const formatted = localMediaListEntry(Number(idStr))
      if (formatted) {
        if (formatted.notes === undefined && existing.mediaListEntry?.notes !== undefined) formatted.notes = existing.mediaListEntry.notes
        if (!changed) { next = { ...cur }; changed = true }
        next[idStr] = { ...existing, mediaListEntry: formatted }
      }
    }
    for (const [idStr, deletedAt] of Object.entries(deletedById)) {
      const existing = cur[idStr]
      if (entriesById[idStr] || !existing?.mediaListEntry || changedAt(existing) > deletedAt) continue
      if (!changed) { next = { ...cur }; changed = true }
      next[idStr] = { ...existing, mediaListEntry: undefined }
    }
    return changed ? next : cur
  })
}

try {
  // Register cold-cache hydration hook without creating a circular import from cache.js.
  if (cache && typeof cache === 'object') {
    cache._localEntryLookup = localMediaListEntry
    Promise.resolve(cache.isReady).then(() => hydrateMediaCacheFromLocalList()).catch(() => {})
  }
} catch {}

// When a peer on LAN or Remote Host merges localList updates while signed out, keep `mediaCache`
// in sync so Home, Details, Schedule, and Notes badges reflect the latest progress/status/notes immediately.
localList.onChange?.(({ source }) => {
  if (source !== 'remote' || isAuthorized()) return
  const snap = localList.snapshot()
  const entriesById = snap?.entries || {}
  const deletedById = snap?.deleted || {}
  mediaCache?.update?.((cur) => {
    if (!cur || typeof cur !== 'object') return cur
    let changed = false
    let next = cur
    for (const [idStr, entry] of Object.entries(entriesById)) {
      const existing = cur[idStr]
      if (!existing) continue
      const formatted = { ...entry, customLists: (entry.customLists || []).map((name) => ({ name, enabled: true })) }
      if (JSON.stringify(existing.mediaListEntry) !== JSON.stringify(formatted)) {
        if (!changed) { next = { ...cur }; changed = true }
        next[idStr] = { ...existing, mediaListEntry: formatted }
      }
    }
    for (const idStr of Object.keys(deletedById)) {
      if (entriesById[idStr]) continue
      const existing = next[idStr]
      if (existing?.mediaListEntry) {
        if (!changed) { next = { ...cur }; changed = true }
        next[idStr] = { ...existing, mediaListEntry: undefined }
      }
    }
    return withoutClearedEntries(next, snap)
  })
})

/**
 * The viewer has a list: signed in, the account's; signed out, the one on this device once something is on it (an empty one leaves
 * the signed-out screens as they were: what airs and what is popular, owner 2026-11-10).
 */
export const hasList = () => !!isAuthorized() || localList.entries().length > 0
/** A show can be put on a list: always (signed out, on this device). */
export const keepsList = () => true

/**
 * Before a sign-in to AniList or MyAnimeList opens (ProfilesModal.svelte): signed out with a list kept on this PC, the warning asks
 * first (words.js; R344: "a warning that signing in to anilist or mal (while signing in) will replace your local history (but still
 * keep it if you decided to sign out so it's not lost)"). True to go on.
 * @param {'AniList' | 'MyAnimeList'} service
 */
export const askBeforeSignIn = (service) => ask(service, { signedIn: isAuthorized(), kept: localList.entries().length })
