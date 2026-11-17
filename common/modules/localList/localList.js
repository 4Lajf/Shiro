/**
 * The list kept on this device while signed out (owner 2026-11-13, R344: "make it save the episodes and lists watched ... it will
 * only be visible locally - and should work the same way like the user was signed in ... at all times write the events in a way so
 * than API calls to anilist or my can replicate it"). Step 1 of the plan (docs/foundation/autopilot/state/plans/
 * read-plans-local-history.md): the list itself, no screen. Nothing uses it yet; the app's calls are wired to it in later steps.
 *
 * - It answers the calls the app makes of the AniList client, in AniList's shapes: `entry(variables)` (the app's variables: `id`,
 *   `status`, `episode`, `repeat`, `score` on 100, `startedAt`, `completedAt`, `lists`) answers `{ data: { SaveMediaListEntry } }`;
 *   `delete({ id | idAni })` answers `{ data: { DeleteMediaListEntry: { deleted } } }`; `collection(mediaOf)` is the
 *   `MediaListCollection` the app reads its lists from.
 * - Every change is kept as one event in the shape of AniList's own call (`SaveMediaListEntry` / `DeleteMediaListEntry`
 *   variables), with its time, so sending it later repeats it; `malCall(event, malId)` words the same event as MyAnimeList's
 *   `PATCH` / `DELETE /v2/anime/{id}/my_list_status`.
 * - Storage is given (`load`, `save`): the app keeps it in this install's own storage; signing in never deletes it.
 *
 * Pure: the storage and the clock are given. Selftest: scripts/local-list-selftest.mjs.
 */

/** AniList's list statuses, and MyAnimeList's word for each (Rewatching is Watching with `is_rewatching` on MyAnimeList). */
export const MAL_STATUS = Object.freeze({ CURRENT: 'watching', REPEATING: 'watching', COMPLETED: 'completed', PAUSED: 'on_hold', DROPPED: 'dropped', PLANNING: 'plan_to_watch' })
const STATUSES = Object.keys(MAL_STATUS)

const int = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.floor(Number(v))) : null)
/** A FuzzyDate `{ year, month, day }`, or null when it names no year. */
const fuzzy = (d) => (d && int(d.year) ? { year: int(d.year), month: int(d.month), day: int(d.day) } : null)

/**
 * @param {{ load: () => any, save: (state: { entries: Record<string, any>, events: any[] }) => void, now?: () => number }} o
 */
export function createLocalList ({ load, save, now = Date.now }) {
  const kept = (() => { try { return load() } catch { return null } })()
  /** By AniList media id. @type {Record<string, any>} */
  const entries = { ...(kept?.entries || {}) }
  /** @type {any[]} */
  const events = Array.isArray(kept?.events) ? [...kept.events] : []
  const persist = () => { try { save({ entries, events }) } catch {} }

  return {
    /** The entry kept for a show, or null. @param {number} mediaId */
    get: (mediaId) => entries[String(Number(mediaId))] || null,
    /** Every entry kept. */
    entries: () => Object.values(entries),
    /** Every change, oldest first, each in AniList's call shape. */
    events: () => events.slice(),
    /**
     * Save a show's entry, as the AniList client's `entry` does.
     * @param {{ id: number, status?: string, episode?: number, repeat?: number, score?: number, startedAt?: any, completedAt?: any, lists?: string[] }} v
     */
    entry (v) {
      const mediaId = int(v?.id)
      if (!mediaId) return { errors: [{ message: 'no show' }] }
      const before = entries[mediaId] || {}
      const status = STATUSES.includes(v.status) ? v.status : (before.status || 'CURRENT')
      const at = now()
      const entry = {
        id: mediaId,
        mediaId,
        status,
        progress: v.episode != null ? int(v.episode) : (before.progress ?? 0),
        repeat: v.repeat != null ? int(v.repeat) : (before.repeat ?? 0),
        // The app passes AniList's raw score (on 100); the cards read it on 10, as AniList answers `score` with POINT_10.
        score: v.score != null ? (int(v.score) || 0) / 10 : (before.score ?? 0),
        startedAt: v.startedAt !== undefined ? fuzzy(v.startedAt) : (before.startedAt ?? null),
        completedAt: v.completedAt !== undefined ? fuzzy(v.completedAt) : (before.completedAt ?? null),
        customLists: Array.isArray(v.lists) ? v.lists.map(String) : (before.customLists ?? []),
        updatedAt: Math.floor(at / 1000)
      }
      entries[mediaId] = entry
      events.push({ at, call: 'SaveMediaListEntry', variables: { mediaId, status: entry.status, progress: entry.progress, repeat: entry.repeat, scoreRaw: Math.round(entry.score * 10), startedAt: entry.startedAt, completedAt: entry.completedAt, customLists: entry.customLists } })
      persist()
      return { data: { SaveMediaListEntry: { ...entry, customLists: entry.customLists.map((name) => ({ name, enabled: true })) } } }
    },
    /** Remove a show from the list, as the AniList client's `delete` does (its `idAni` is the entry's id: here the show's). */
    delete (v) {
      const mediaId = int(v?.idAni ?? v?.id)
      if (!mediaId || !entries[mediaId]) return { data: { DeleteMediaListEntry: { deleted: false } } }
      delete entries[mediaId]
      events.push({ at: now(), call: 'DeleteMediaListEntry', variables: { mediaId } })
      persist()
      return { data: { DeleteMediaListEntry: { deleted: true } } }
    },
    /**
     * The lists in AniList's `MediaListCollection` shape, one list per status that has shows.
     * @param {(mediaId: number) => any} mediaOf the app's data of a show (its media cache); a show it does not know is left out
     */
    collection (mediaOf) {
      const lists = STATUSES.map((status) => ({
        status,
        entries: Object.values(entries)
          .filter((e) => e.status === status)
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .map((e) => {
            const media = mediaOf(e.mediaId)
            return media ? { media: { ...media, mediaListEntry: { ...e, customLists: e.customLists.map((name) => ({ name, enabled: true })) } } } : null
          })
          .filter(Boolean)
      })).filter((l) => l.entries.length)
      return { data: { MediaListCollection: { lists } } }
    },
    /** Delete everything kept (Settings, R344: "make possible to delete it in the settings"). */
    clear () {
      for (const k of Object.keys(entries)) delete entries[k]
      events.length = 0
      persist()
    }
  }
}

/**
 * One kept change as MyAnimeList's own call, for sending (R344: "import their local history to anilist or mal").
 * @param {{ call: string, variables: any }} event
 * @param {number} malId the show's MyAnimeList id
 * @returns {{ method: 'PATCH' | 'DELETE', path: string, body?: Record<string, string> } | null}
 */
export function malCall (event, malId) {
  const id = int(malId)
  if (!id || !event) return null
  const path = `/v2/anime/${id}/my_list_status`
  if (event.call === 'DeleteMediaListEntry') return { method: 'DELETE', path }
  if (event.call !== 'SaveMediaListEntry') return null
  const v = event.variables || {}
  const date = (d) => (d?.year ? [d.year, d.month, d.day].filter(Boolean).map((n, i) => (i ? String(n).padStart(2, '0') : String(n))).join('-') : null)
  const body = {
    status: MAL_STATUS[v.status] || 'watching',
    is_rewatching: String(v.status === 'REPEATING'),
    num_watched_episodes: String(v.progress ?? 0),
    score: String(Math.round((v.scoreRaw ?? 0) / 10))
  }
  if (date(v.startedAt)) body.start_date = date(v.startedAt)
  if (date(v.completedAt)) body.finish_date = date(v.completedAt)
  return { method: 'PATCH', path, body }
}
