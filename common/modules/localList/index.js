/**
 * The app's side of the list kept on this device while signed out (owner 2026-11-13, R344: "should work the same way like the user
 * was signed in"; step 2 of its plan, docs/foundation/autopilot/state/plans/read-plans-local-history.md). `localClient` answers the
 * calls the app makes of a list site's client (`userLists`, `getUserLists`, `entry`, `delete`), so `Helper.getClient()` hands it
 * out when no account is signed in; `hasList()` is what a screen asks when it means "the viewer has a list" rather than "the viewer
 * has an account" (signed in: the account's; signed out: this device's).
 *
 * Signing in never deletes it: while signed in the account's client is used and this one is left as it was; after signing out it is
 * there again. Kept in this install's own storage (`shiru.localList`).
 *
 * Signed out the app words scores on 10, as for MyAnimeList (`Helper.isAniAuth()` is false): they are kept as AniList's raw score on
 * 100. A delete without an AniList id names the show by its MyAnimeList id (Scoring.svelte): found through the app's show data.
 */
import { mediaCache } from '@/modules/cache.js'
import { isAuthorized } from '@/modules/settings.js'
import { createLocalList, MAL_STATUS } from './localList.js'
import { askBeforeSignIn as ask } from './words.js'

const KEY = 'shiru.localList'

export const localList = createLocalList({
  load: () => JSON.parse(globalThis.localStorage?.getItem(KEY) || 'null'),
  save: (state) => globalThis.localStorage?.setItem(KEY, JSON.stringify(state))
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
 * (malAniListIds.js). A show whose MyAnimeList id the app does not know is left out.
 */
const answer = () => Promise.resolve({
  data: {
    MediaList: localList.entries()
      .map((e) => ({ e, media: mediaOf(e.mediaId) || buildFallbackMediaFromEntry(e) }))
      .filter(({ media }) => Number(media?.idMal) > 0)
      .sort((a, b) => b.e.updatedAt - a.e.updatedAt)
      .map(({ e, media }) => ({
        node: {
          id: Number(media.idMal),
          title: media.title?.userPreferred || media.title?.romaji || '',
          num_episodes: media.episodes || 0,
          my_list_status: {
            status: MAL_STATUS[e.status] || 'watching',
            is_rewatching: e.status === 'REPEATING',
            num_episodes_watched: e.progress || 0,
            score: e.score || 0,
            ...(e.notes !== undefined ? { comments: e.notes } : {}),
            updated_at: new Date(e.updatedAt * 1000).toISOString()
          }
        }
      }))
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
  /** The lists in MyAnimeList's shape (above); a sort asked for is left to the caller. */
  getUserLists () {
    return answer()
  },
  /** @param {{ id: number, score?: number } & Record<string, any>} variables the app's, score on 10 */
  async entry (variables) {
    const meta = variables?.meta || extractMediaMeta(mediaOf(variables?.id))
    const res = localList.entry({
      ...variables,
      score: variables?.score != null ? Number(variables.score) * 10 : undefined,
      ...(meta ? { meta } : {})
    })
    return res
  },
  /** @param {{ id?: number, idAni?: number, idMal?: number }} variables */
  async delete (variables) {
    const res = localList.delete({ idAni: anilistIdOf(variables) })
    return res
  }
}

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
    if (snap?.clearedAt > 0 && Object.keys(entriesById).length === 0) {
      for (const [idStr, existing] of Object.entries(next)) {
        if (existing?.mediaListEntry) {
          if (!changed) { next = { ...cur }; changed = true }
          next[idStr] = { ...existing, mediaListEntry: undefined }
        }
      }
    }
    return next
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
