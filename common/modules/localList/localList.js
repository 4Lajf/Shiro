/**
 * The list kept on this device while signed out (owner 2026-11-13, R344: "make it save the episodes and lists watched ... it will
 * only be visible locally - and should work the same way like the user was signed in ... at all times write the events in a way so
 * than API calls to anilist or my can replicate it"). Core local list store and event log.
 *
 * - It answers the calls the app makes of the AniList client, in AniList's shapes: `entry(variables)` (the app's variables: `id`,
 *   `status`, `episode`, `repeat`, `score` on 100, `startedAt`, `completedAt`, `lists`) answers `{ data: { SaveMediaListEntry } }`;
 *   `delete({ id | idAni })` answers `{ data: { DeleteMediaListEntry: { deleted } } }`; `collection(mediaOf)` is the
 *   `MediaListCollection` the app reads its lists from.
 * - `events()` words what is kept as AniList's own calls (`SaveMediaListEntry` / `DeleteMediaListEntry` variables), so sending them
 *   repeats the list; `malCall(event, malId)` words the same event as MyAnimeList's `PATCH` / `DELETE /v2/anime/{id}/my_list_status`.
 *   They are made from the entries and the removals: each names the whole entry, so a show's last one says all the earlier ones did.
 *   Every single one used to be stored, which grew the list with each episode until the storage was full.
 * - Storage is given (`load`, `save`): the app keeps it in this install's own storage; signing in never deletes it. A change that
 *   could not be saved is taken back and answered as an error.
 *
 * Pure: the storage and the clock are given. Selftest: scripts/local-list-selftest.mjs.
 */

/** AniList's list statuses, and MyAnimeList's word for each (Rewatching is Watching with `is_rewatching` on MyAnimeList). */
export const MAL_STATUS = Object.freeze({ CURRENT: 'watching', REPEATING: 'watching', COMPLETED: 'completed', PAUSED: 'on_hold', DROPPED: 'dropped', PLANNING: 'plan_to_watch' })
const STATUSES = Object.keys(MAL_STATUS)

const int = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.floor(Number(v))) : null)
/** A FuzzyDate `{ year, month, day }`, or null when it names no year. */
const fuzzy = (d) => (d && int(d.year) ? { year: int(d.year), month: int(d.month), day: int(d.day) } : null)

/** Compact, sanitized display metadata kept beside a local entry so synced devices can render shows even offline. */
function sanitizeMeta (raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const str = (v, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
  const titleObj = raw.title && typeof raw.title === 'object' ? raw.title : null
  const title = titleObj
    ? {
        ...(str(titleObj.userPreferred) ? { userPreferred: str(titleObj.userPreferred) } : {}),
        ...(str(titleObj.romaji) ? { romaji: str(titleObj.romaji) } : {}),
        ...(str(titleObj.english) ? { english: str(titleObj.english) } : {}),
        ...(str(titleObj.native) ? { native: str(titleObj.native) } : {})
      }
    : null
  const coverObj = raw.coverImage && typeof raw.coverImage === 'object' ? raw.coverImage : null
  const safeUrl = (u) => {
    const s = str(u, 400)
    return s && /^https?:\/\//i.test(s) ? s : null
  }
  const coverImage = coverObj
    ? {
        ...(safeUrl(coverObj.extraLarge) ? { extraLarge: safeUrl(coverObj.extraLarge) } : {}),
        ...(safeUrl(coverObj.medium) ? { medium: safeUrl(coverObj.medium) } : {}),
        ...(str(coverObj.color, 24) ? { color: str(coverObj.color, 24) } : {})
      }
    : null
  const out = {}
  const idMal = int(raw.idMal)
  if (idMal && idMal > 0) out.idMal = idMal
  if (title && Object.keys(title).length) out.title = title
  if (coverImage && Object.keys(coverImage).length) out.coverImage = coverImage
  const eps = int(raw.episodes)
  if (eps && eps > 0) out.episodes = eps
  const dur = int(raw.duration)
  if (dur && dur > 0) out.duration = dur
  const format = str(raw.format, 32)
  if (format) out.format = format
  const status = str(raw.status, 32)
  if (status) out.status = status
  return Object.keys(out).length ? out : null
}

/**
 * @param {{ load: () => any, save: (state: { entries: Record<string, any>, deleted: Record<string, number>, clearedAt: number }) => void, now?: () => number, onSaveFailed?: (error: any) => void }} o
 *   `save` throws when it could not save; `onSaveFailed` is told then
 */
export function createLocalList ({ load, save, now = Date.now, onSaveFailed = () => {} }) {
  const kept = (() => { try { return load() } catch { return null } })()
  /** By AniList media id. @type {Record<string, any>} */
  let entries = { ...(kept?.entries || {}) }
  /** Tombstones by AniList media id (epoch seconds). @type {Record<string, number>} */
  let deleted = {}
  if (kept?.deleted && typeof kept.deleted === 'object') {
    for (const [k, v] of Object.entries(kept.deleted)) {
      const id = int(k)
      const sec = int(v)
      if (id && sec) deleted[id] = sec
    }
  }
  // Older lists stored every change: only a removal says something the entries do not.
  for (const ev of Array.isArray(kept?.events) ? kept.events : []) {
    if (ev?.call === 'DeleteMediaListEntry') {
      const id = int(ev?.variables?.mediaId)
      const sec = int(Math.floor((Number(ev.at) || 0) / 1000))
      if (id && sec && !entries[id] && sec > (deleted[id] || 0)) deleted[id] = sec
    }
  }
  let clearedAt = int(kept?.clearedAt) || 0
  /** @type {Set<(info: { source: 'local' | 'remote' | 'shows' }) => void>} */
  const listeners = new Set()
  const notify = (source) => {
    for (const fn of listeners) {
      try { fn({ source }) } catch {}
    }
  }
  /**
   * Makes a change and saves the list once. One that could not be saved is taken back: shown as kept, it was gone at the next start.
   * @param {'local' | 'remote'} source @param {() => boolean | void} make false: nothing changed @param {{ isToldByCaller?: boolean }} [o]
   * @returns {{ changed: boolean, error?: any }}
   */
  const change = (source, make, { isToldByCaller = false } = {}) => {
    const before = { entries, deleted, clearedAt }
    entries = { ...entries }
    deleted = { ...deleted }
    if (make() === false) return { changed: false }
    try {
      save({ entries, deleted, clearedAt })
    } catch (err) {
      ({ entries, deleted, clearedAt } = before)
      console.warn('[localList] failed to persist local watchlist:', err?.message || err)
      if (!isToldByCaller) onSaveFailed(err)
      return { changed: false, error: err }
    }
    notify(source)
    return { changed: true }
  }
  const notSaved = (error) => ({ errors: [{ message: 'The list on this device could not be saved', cause: error }] })

  /** One show's entry with what is named of it changed. @param {number} mediaId @param {any} v @param {number} at */
  const put = (mediaId, v, at) => {
    const before = entries[mediaId] || {}
    const sec = Math.floor(at / 1000)
    const prevDel = int(deleted[mediaId]) || 0
    const prevUpdatedAt = int(before?.updatedAt) || 0
    const updatedAt = Math.max(sec, prevUpdatedAt ? prevUpdatedAt + 1 : 0, prevDel ? prevDel + 1 : 0, clearedAt && sec <= clearedAt ? clearedAt + 1 : 0)
    delete deleted[mediaId]
    const hasNoteUpdate = v.notes !== undefined
    const nextNotes = hasNoteUpdate ? String(v.notes ?? '').slice(0, 2000) : before.notes
    const nextNotesAt = hasNoteUpdate ? updatedAt : before.notesAt
    const nextMeta = sanitizeMeta(v.meta) || before.meta || null
    const entry = {
      id: mediaId,
      mediaId,
      status: STATUSES.includes(v.status) ? v.status : (before.status || 'CURRENT'),
      progress: v.episode != null ? int(v.episode) : (before.progress ?? 0),
      repeat: v.repeat != null ? int(v.repeat) : (before.repeat ?? 0),
      // The app passes AniList's raw score (on 100); the cards read it on 10, as AniList answers `score` with POINT_10.
      score: v.score != null ? (int(v.score) || 0) / 10 : (before.score ?? 0),
      startedAt: v.startedAt !== undefined ? fuzzy(v.startedAt) : (before.startedAt ?? null),
      completedAt: v.completedAt !== undefined ? fuzzy(v.completedAt) : (before.completedAt ?? null),
      customLists: Array.isArray(v.lists) ? v.lists.map(String) : (before.customLists ?? []),
      ...(nextNotes !== undefined ? { notes: nextNotes } : {}),
      ...(nextNotesAt !== undefined ? { notesAt: nextNotesAt } : {}),
      ...(nextMeta ? { meta: nextMeta } : {}),
      updatedAt
    }
    entries[mediaId] = entry
    return entry
  }

  return {
    /** Subscribe to list mutations (`{ source: 'local' | 'remote' }`; 'shows': `showsArrived`). Returns unsubscribe function. */
    onChange (fn) {
      if (typeof fn !== 'function') return () => {}
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    /** The entry kept for a show, or null. @param {number} mediaId */
    get: (mediaId) => entries[String(Number(mediaId))] || null,
    /** Every entry kept. */
    entries: () => Object.values(entries),
    /** What is kept as AniList's own calls, oldest first: each show's entry, and each removal. */
    events: () => [
      ...Object.values(entries).map((e) => ({
        at: (int(e.updatedAt) || 0) * 1000,
        call: 'SaveMediaListEntry',
        variables: {
          mediaId: e.mediaId,
          status: e.status,
          progress: e.progress,
          repeat: e.repeat,
          scoreRaw: Math.round((Number(e.score) || 0) * 10),
          startedAt: e.startedAt ?? null,
          completedAt: e.completedAt ?? null,
          ...(e.notes !== undefined ? { notes: e.notes } : {}),
          customLists: e.customLists || []
        }
      })),
      ...Object.entries(deleted).map(([id, sec]) => ({ at: sec * 1000, call: 'DeleteMediaListEntry', variables: { mediaId: Number(id) } }))
    ].sort((a, b) => a.at - b.at),
    /** The shows' data arrived, nothing on the list changed: whoever draws it draws it again. */
    showsArrived: () => notify('shows'),
    /** Compact serializable snapshot for cross-device remote profile sync (entries + delete markers + clearedAt). */
    snapshot: () => ({ entries: { ...entries }, deleted: { ...deleted }, clearedAt }),
    /**
     * Merge a remote local-list snapshot into this device's list using newest timestamps per show,
     * honoring remote deletions, local deletions, and whole-list clears.
     * @param {{ entries?: Record<string, any>, deleted?: Record<string, number>, events?: any[], clearedAt?: number } | null} remote
     * @returns {boolean} true if any local state changed
     */
    merge: (remote) => !!remote && typeof remote === 'object' && change('remote', () => {
      let changed = false

      const remoteClearedAt = int(remote.clearedAt) || 0
      if (remoteClearedAt > clearedAt) {
        clearedAt = remoteClearedAt
        changed = true
        for (const k of Object.keys(entries)) {
          if ((int(entries[k]?.updatedAt) || 0) <= clearedAt) {
            delete entries[k]
          }
        }
        for (const k of Object.keys(deleted)) {
          if ((int(deleted[k]) || 0) <= clearedAt) delete deleted[k]
        }
      }

      /** @type {Record<string, any>} */
      const remoteEntries = {}
      if (remote.entries && typeof remote.entries === 'object') {
        for (const raw of Object.values(remote.entries)) {
          const mediaId = int(raw?.mediaId ?? raw?.id)
          if (!mediaId || !STATUSES.includes(raw?.status)) continue
          remoteEntries[mediaId] = raw
        }
      }

      /** @type {Record<string, number>} */
      const remoteDeletes = {}
      if (remote.deleted && typeof remote.deleted === 'object') {
        for (const [k, v] of Object.entries(remote.deleted)) {
          const id = int(k)
          const sec = int(v)
          if (id && sec && sec > (remoteDeletes[id] || 0)) remoteDeletes[id] = sec
        }
      }
      if (Array.isArray(remote.events)) {
        for (const ev of remote.events) {
          if (ev?.call === 'DeleteMediaListEntry') {
            const id = int(ev?.variables?.mediaId)
            const sec = int(Math.floor((Number(ev.at) || 0) / 1000))
            if (id && sec && sec > (remoteDeletes[id] || 0)) remoteDeletes[id] = sec
          }
        }
      }

      for (const [idStr, delSec] of Object.entries(remoteDeletes)) {
        const remEntry = remoteEntries[idStr]
        if (remEntry && (int(remEntry.updatedAt) || 0) > delSec) continue
        if (delSec > clearedAt && delSec > (deleted[idStr] || 0)) {
          deleted[idStr] = delSec
          changed = true
        }
        const current = entries[idStr]
        if (current && delSec >= (int(current.updatedAt) || 0)) {
          delete entries[idStr]
          changed = true
        }
      }

      for (const [idStr, raw] of Object.entries(remoteEntries)) {
        const mediaId = Number(idStr)
        const remoteUpdatedAt = int(raw.updatedAt) || 0
        if (clearedAt > 0 && remoteUpdatedAt <= clearedAt) continue
        const localDel = int(deleted[idStr]) || 0
        if (localDel > 0 && remoteUpdatedAt <= localDel) continue
        const current = entries[idStr]
        const remoteNotesPresent = typeof raw.notes === 'string'
        const remoteNotesAt = int(raw.notesAt) ?? (remoteNotesPresent ? remoteUpdatedAt : 0)
        const localNotesAt = int(current?.notesAt) ?? 0
        let entryChanged = false
        let noteChanged = false
        let nextEntry = current ? { ...current } : null

        const remoteMeta = sanitizeMeta(raw.meta)
        if (!current || remoteUpdatedAt > (int(current.updatedAt) || 0)) {
          const nextMeta = remoteMeta || current?.meta || null
          nextEntry = {
            id: mediaId,
            mediaId,
            status: raw.status,
            progress: int(raw.progress) ?? 0,
            repeat: int(raw.repeat) ?? 0,
            score: Number.isFinite(Number(raw.score)) ? Math.max(0, Math.min(10, Number(raw.score))) : 0,
            startedAt: fuzzy(raw.startedAt),
            completedAt: fuzzy(raw.completedAt),
            customLists: Array.isArray(raw.customLists) ? raw.customLists.map(String) : [],
            // Preserve local note independently so a newer remote progress tick never clobbers a newer local note.
            ...(current?.notes !== undefined ? { notes: current.notes } : {}),
            ...(localNotesAt > 0 ? { notesAt: localNotesAt } : {}),
            ...(nextMeta ? { meta: nextMeta } : {}),
            updatedAt: remoteUpdatedAt
          }
          entryChanged = true
        } else if (nextEntry && !nextEntry.meta && remoteMeta) {
          nextEntry.meta = remoteMeta
          entryChanged = true
        }

        if (nextEntry && remoteNotesPresent && (!current || remoteNotesAt > (int(nextEntry.notesAt) || 0))) {
          const cleanNotes = String(raw.notes).slice(0, 2000)
          if (nextEntry.notes !== cleanNotes || (int(nextEntry.notesAt) || 0) !== remoteNotesAt) {
            nextEntry.notes = cleanNotes
            nextEntry.notesAt = remoteNotesAt
            noteChanged = true
          }
        }

        if (nextEntry && (entryChanged || noteChanged)) {
          entries[idStr] = nextEntry
          delete deleted[idStr]
          changed = true
        }
      }
      return changed
    }).changed,
    /**
     * Save a show's entry, as the AniList client's `entry` does.
     * @param {{ id: number, status?: string, episode?: number, repeat?: number, score?: number, startedAt?: any, completedAt?: any, lists?: string[] }} v
     */
    entry (v) {
      const mediaId = int(v?.id)
      if (!mediaId) return { errors: [{ message: 'no show' }] }
      let entry
      const { error } = change('local', () => { entry = put(mediaId, v, now()) })
      if (error) return notSaved(error)
      return { data: { SaveMediaListEntry: { ...entry, customLists: entry.customLists.map((name) => ({ name, enabled: true })) } } }
    },
    /**
     * Save many shows with one save, all of them or none (a list file): saved one by one, each rewrote the whole list.
     * @param {any[]} list each as `entry` takes it
     * @returns {any[] | null} the entries as kept; null when they could not be saved, which the caller says
     */
    entryAll (list) {
      const kept = []
      const { error } = change('local', () => {
        for (const v of list || []) {
          const mediaId = int(v?.id)
          if (mediaId) kept.push(put(mediaId, v, now()))
        }
        return kept.length > 0
      }, { isToldByCaller: true })
      return error ? null : kept
    },
    /** Remove a show from the list, as the AniList client's `delete` does (its `idAni` is the entry's id: here the show's). */
    delete (v) {
      const mediaId = int(v?.idAni ?? v?.id)
      if (!mediaId || !entries[mediaId]) return { data: { DeleteMediaListEntry: { deleted: false } } }
      const { error } = change('local', () => {
        const delSec = Math.max(Math.floor(now() / 1000), int(entries[mediaId]?.updatedAt) || 0)
        delete entries[mediaId]
        deleted[mediaId] = Math.max(int(deleted[mediaId]) || 0, delSec)
      })
      if (error) return notSaved(error)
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
    /** Delete everything kept (Settings, R344: "make possible to delete it in the settings"). @returns {boolean} whether it is gone */
    clear: () => change('local', () => {
      let maxEntrySec = 0
      for (const e of Object.values(entries)) {
        const u = int(e?.updatedAt) || 0
        if (u > maxEntrySec) maxEntrySec = u
      }
      clearedAt = Math.max(clearedAt, Math.floor(now() / 1000), maxEntrySec)
      entries = {}
      deleted = {}
    }).changed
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
  if (v.notes !== undefined) body.comments = String(v.notes)
  return { method: 'PATCH', path, body }
}
