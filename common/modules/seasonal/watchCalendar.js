/**
 * My calendar: the shell around the pure core (`watchCalendarCore.js`). It keeps the schedules in this install's storage,
 * publishes them into the leaf stores (`watchCalendarStore.js`), reads show data and list entries for the cards, and
 * merges schedules arriving over LAN Library Sync (`lanSync/client.js`).
 *
 * Loading this module only reads storage. Nothing listens, polls or fetches until `initWatchCalendar()` runs (App.svelte
 * `onMount`, beside `initLibrary()` / `initLanLibrarySync()`).
 *
 * Storage:
 * - `shiro-watch-calendar-v1`: `{ version: 1, plans, deleted }` (synced over LAN)
 * - `shiro-watch-calendar-seen-progress`: last list progress seen per account and schedule (this device only)
 * - `shiro-watch-calendar-seen-ratios`: furthest playback share seen per show and episode (this device only)
 * - `shiro-watch-calendar-zero-offsets`: whether a show numbers from Episode 0 (this device only)
 * - `shiro-watch-calendar-reminded-v1`: session reminders already shown on this PC (this device only)
 */
import { toast } from 'svelte-sonner'
import { tellNotSaved } from '@/modules/notSaved.js'
import { cache, mediaCache } from '@/modules/cache.js'
import { localList, extractMediaMeta } from '@/modules/localList/index.js'
import { status } from '@/modules/networking.js'
// The AniList client first: entering the providers through helper.js first meets anime.js / sections.js mid-load.
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { malClient } from '@/modules/providers/myanimelist/myanimelist.js'
import { hasZeroEpisode, getAniMappings, setStatus, getMediaMaxEp } from '@/modules/anime/anime.js'
import Helper from '@/modules/providers/helper.js'
import { getAllAnimeProgress, onAnimeProgressSaved, onAnimeProgressMerged, onAnimeProgressReset } from '@/modules/anime/animeprogress.js'
import { settings } from '@/modules/settings.js'
import { shownByAdult } from '@/modules/anime/adultContent.js'
import { liveNoteOf, notesVersion, saveAnimeNote } from '@/modules/animeNotes.js'
import { parseAnimeNote } from '@/modules/animeNotesCore.js'
import {
  mergeWatchCalendars,
  sanitizeWatchCalendar,
  sanitizeWatchPlan,
  detectWatchCalendarConflicts,
  conflictCoreSig
} from '@/modules/lanSync/protocol.js'
// A namespace import: the reminders call what the platform's bridge has (COMMON.notify on a PC, ANDROID on a phone).
import * as bridge from '@/modules/bridge.js'
import { SUPPORTS } from '@/modules/support.js'
import {
  watchPlans,
  watchCalendarVersion,
  visiblePlansByMedia,
  aniListsReady,
  malListsReady,
  calendarConflicts,
  calendarSyncBridge
} from './watchCalendarStore.js'
import {
  attachLocalListEntry,
  buildListStatusPayload,
  buildReminderItems,
  projectCalendarRange,
  peopleOfNote,
  DAY_MS,
  REMINDER_LATE_MS,
  addDaysToKey,
  canRebindLocalPlan,
  carrySlotMeta,
  deleteTimestamp,
  isDateKey,
  isOccupiedDate,
  isTimeString,
  listProgressTransition,
  localDateKey,
  markActionState as coreMarkActionState,
  matchPlaybackToSession,
  matchUnmatchedTitleToPlan,
  nextFieldTimestamp,
  nextPlanTimestamp,
  normalizeMalListStatus,
  ownerGroupPatch,
  ownerSharedPatch,
  playbackThreshold,
  resolvePlanCursor,
  selectPrimaryVisiblePlan,
  settleEditedDays,
  totalEpisodesOf,
  isSingleSitting,
  MAX_EPISODES_PER_SESSION
} from './watchCalendarCore.js'

export const CALENDAR_KEY = 'shiro-watch-calendar-v1'
export const DIRTY_PLANS_KEY = 'shiro-watch-calendar-dirty-v1'
export const SEEN_PROGRESS_KEY = 'shiro-watch-calendar-seen-progress'
export const SEEN_RATIOS_KEY = 'shiro-watch-calendar-seen-ratios'
export const ZERO_OFFSETS_KEY = 'shiro-watch-calendar-zero-offsets'
const ZERO_OFFSET_TTL_MS = 30 * 86_400_000
const HYDRATE_RETRY_MS = 30 * 60_000
const HYDRATE_BATCH = 50

// ---------------------------------------------------------------------------------------------------------------------
// Storage (read synchronously on import)
// ---------------------------------------------------------------------------------------------------------------------

function readJson (key, fallback) {
  try {
    const raw = globalThis.localStorage?.getItem(key)
    if (!raw) return fallback
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : fallback
  } catch {
    return fallback
  }
}

function writeJson (key, value) {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value))
    return true
  } catch (err) {
    console.warn('[watchCalendar] could not save', key, err?.message || err)
    return false
  }
}

const emptyCalendar = () => ({ version: 1, plans: {}, deleted: {} })

let state = sanitizeWatchCalendar(readJson(CALENDAR_KEY, null)) || emptyCalendar()
/** @type {Record<string, { kind: 'edit' | 'delete', baseUpdatedAt: number, updatedAt: number }>} */
let dirtyPlans = readJson(DIRTY_PLANS_KEY, {})
/** @type {Record<string, Record<string, number>>} account -> schedule id -> list progress */
let seenProgress = readJson(SEEN_PROGRESS_KEY, {})

function markPlanDirty (planId, kind, baseUpdatedAt, updatedAt) {
  if (!planId) return
  const prev = dirtyPlans[planId]
  dirtyPlans = {
    ...dirtyPlans,
    [planId]: {
      kind,
      baseUpdatedAt: prev && Number.isFinite(Number(prev.baseUpdatedAt)) ? Number(prev.baseUpdatedAt) : (Number(baseUpdatedAt) || 0),
      updatedAt: Number(updatedAt) || 0
    }
  }
  writeJson(DIRTY_PLANS_KEY, dirtyPlans)
}

/**
 * Mark schedules present in a synced snapshot as acknowledged by a remote host or LAN peer
 * so subsequent sequential online edits/deletions are never mistaken for offline conflicts.
 * @param {any} [syncedSnap]
 */
export function markWatchCalendarSynced (syncedSnap = null) {
  const keys = Object.keys(dirtyPlans)
  if (!keys.length) return
  const next = { ...dirtyPlans }
  let changed = false
  for (const planId of keys) {
    const entry = next[planId]
    if (!entry) continue
    if (!syncedSnap || typeof syncedSnap !== 'object') {
      delete next[planId]
      changed = true
      continue
    }
    const ackTs = entry.kind === 'delete'
      ? (Number(syncedSnap.deleted?.[planId]) || 0)
      : (Number(syncedSnap.plans?.[planId]?.updatedAt) || 0)
    if (ackTs >= (Number(entry.updatedAt) || 0)) {
      delete next[planId]
      changed = true
    }
  }
  if (changed) {
    dirtyPlans = next
    writeJson(DIRTY_PLANS_KEY, dirtyPlans)
  }
}
/** @type {Record<string, Record<string, number>>} show id -> list episode -> playback share */
let seenRatios = readJson(SEEN_RATIOS_KEY, {})
/** @type {Record<string, { offset: 0 | 1, checkedAt: number }>} */
let zeroOffsets = readJson(ZERO_OFFSETS_KEY, {})

const listeners = new Set()
let initialized = false

// ---------------------------------------------------------------------------------------------------------------------
// Accounts & publishing
// ---------------------------------------------------------------------------------------------------------------------

/** The account schedules are written for now: `ani:<id>`, `mal:<id>`, `'local'` when signed out, null while loading. */
export function activeOwner () {
  if (Helper.isAniAuth()) {
    const id = anilistClient.userID?.viewer?.data?.Viewer?.id
    return id != null && id !== '' ? `ani:${id}` : null
  }
  if (Helper.isMalAuth()) {
    const id = malClient.userID?.viewer?.data?.Viewer?.id
    return id != null && id !== '' ? `mal:${id}` : null
  }
  return 'local'
}

/** Every schedule kept on this device, oldest id first. */
export function allPlans () {
  return Object.values(state.plans).sort((a, b) => a.id.localeCompare(b.id))
}

/** One schedule by its id. @param {string} planId */
export function getWatchPlan (planId) {
  return state.plans[planId] || null
}

function publish () {
  const plans = allPlans()
  watchPlans.set(plans)
  const owner = activeOwner()
  const map = new Map()
  for (const plan of plans) {
    if (map.has(plan.mediaId)) continue
    const primary = selectPrimaryVisiblePlan(plans, plan.mediaId, owner)
    if (primary) map.set(plan.mediaId, primary)
  }
  visiblePlansByMedia.set(map)
}

/** Ask every calendar card to read its show again. */
export function bumpWatchCalendarVersion () {
  watchCalendarVersion.update((n) => n + 1)
}

publish()

/**
 * Listen for calendar changes. `source`: 'local' (made on this device, Undo included) or 'remote' (merged from LAN).
 * @param {(e: { source: string }) => void} fn
 */
export function onWatchCalendarChange (fn) {
  if (typeof fn !== 'function') return () => {}
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function emit (source) {
  for (const fn of [...listeners]) {
    try {
      fn({ source })
    } catch (err) {
      console.error('[watchCalendar] listener failed', err)
    }
  }
}

const reminderListeners = new Set()

/**
 * Listen for anything session reminders depend on (schedules, list progress, show data, notes). Stage 5 hooks its
 * rescheduling here; callers should debounce, as one user action can report several reasons.
 * @param {(e: { reason: string }) => void} fn
 * @returns {() => void} unsubscribe
 */
export function onReminderDepsChanged (fn) {
  if (typeof fn !== 'function') return () => {}
  reminderListeners.add(fn)
  return () => reminderListeners.delete(fn)
}

function scheduleRemindersHook (reason) {
  for (const fn of [...reminderListeners]) {
    try {
      fn({ reason })
    } catch (err) {
      console.error('[watchCalendar] reminder listener failed', err)
    }
  }
}

const NOT_SAVED_TITLE = 'Your calendar was not saved'
/** What an action answers when `commit` did not go through: the viewer was told there. */
const NOT_SAVED = Object.freeze({ ok: false, reason: 'storage' })

/**
 * Store a new calendar state, as peers will see it. One that cannot be stored is taken back, and the viewer is told.
 * @param {{ isByItself?: boolean }} [o] as for `tellNotSaved`
 * @returns {boolean} whether it was stored
 */
function commit (next, source = 'local', o = {}) {
  const clean = sanitizeWatchCalendar(next) || emptyCalendar()
  for (const id of Object.keys(next.plans || {})) {
    if (!clean.plans[id]) console.warn('[watchCalendar] dropped an invalid schedule', id)
  }
  if (!writeJson(CALENDAR_KEY, clean)) {
    tellNotSaved(NOT_SAVED_TITLE, o)
    return false
  }
  state = clean
  publish()
  bumpWatchCalendarVersion()
  emit(source)
  scheduleRemindersHook('calendar')
  return true
}

const withPlan = (plan) => ({ ...state, plans: { ...state.plans, [plan.id]: plan }, deleted: { ...state.deleted } })

// ---------------------------------------------------------------------------------------------------------------------
// Show data & list entries
// ---------------------------------------------------------------------------------------------------------------------

/** An AniList-shaped show built from a schedule's stored metadata (offline, or before show data loads). */
function fallbackMediaOf (plan) {
  const meta = plan?.meta || {}
  const title = meta.title?.userPreferred || meta.title?.english || meta.title?.romaji || `Anime #${plan.mediaId}`
  return {
    id: plan.mediaId,
    idMal: meta.idMal || null,
    title: { userPreferred: title, romaji: meta.title?.romaji || title, english: meta.title?.english || null, native: meta.title?.native || null },
    coverImage: { extraLarge: meta.coverImage?.extraLarge || meta.coverImage?.medium || null, medium: meta.coverImage?.medium || meta.coverImage?.extraLarge || null, color: meta.coverImage?.color || null },
    episodes: meta.episodes || null,
    duration: meta.duration || null,
    format: meta.format || null,
    status: meta.status || null
  }
}

/** The show a calendar card shows: the app's show data, else the schedule's stored metadata; signed out, with this device's list entry. */
export function resolveCalendarMedia (plan, mediaCacheVal = mediaCache?.value) {
  if (!plan) return null
  const cached = mediaCacheVal?.[plan.mediaId]
  const media = cached || fallbackMediaOf(plan)
  if (!Helper.isAuthorized()) return attachLocalListEntry(media, localList.get(plan.mediaId))
  return media
}

/** The schedules of shows the Adult content setting does not hide. @param {any[]} plans */
export const shownPlans = (plans) => shownByAdult(plans, settings?.value?.adult, resolveCalendarMedia)

/** A show's live list entry: this device's list when signed out, else the account's entry in the show data. */
export function liveListEntryOf (mediaId) {
  if (!Helper.isAuthorized()) return localList.get(mediaId)
  return mediaCache?.value?.[mediaId]?.mediaListEntry ?? null
}

/** Signed out: put this device's list entries onto the show data, so menus and notes see the show as listed. */
export function ensureLocalListInMediaCache (mediaIds) {
  if (Helper.isAuthorized()) return 0
  const cur = mediaCache?.value
  if (!cur) return 0
  const patch = {}
  for (const raw of mediaIds || []) {
    const id = Number(raw)
    const media = cur[id]
    if (!media) continue
    const nextEntry = attachLocalListEntry(media, localList.get(id)).mediaListEntry
    if (JSON.stringify(nextEntry ?? null) !== JSON.stringify(media.mediaListEntry ?? null)) patch[id] = { ...media, mediaListEntry: nextEntry }
  }
  const count = Object.keys(patch).length
  if (count) mediaCache.update((c) => ({ ...c, ...patch }))
  return count
}

/** Where a schedule's next episode comes from, as the cards read it. */
export function cursorInfoFor (plan, media = resolveCalendarMedia(plan)) {
  const owner = activeOwner()
  const entry = plan?.progressMode === 'list' ? liveListEntryOf(plan.mediaId) : null
  const liveProgress = entry && entry.status ? Number(entry.progress) || 0 : null
  return resolvePlanCursor({
    plan,
    activeOwner: owner,
    liveProgress,
    lastSeen: owner ? seenProgress[owner]?.[plan.id] ?? null : null,
    signedOut: !Helper.isAuthorized(),
    isMal: Boolean(Helper.isMalAuth()),
    isAniAuth: Boolean(Helper.isAniAuth()),
    aniListsReady: aniListsReady.value,
    media
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// Episode 0
// ---------------------------------------------------------------------------------------------------------------------

const zeroInflight = new Map()

/** 1 when a show numbers from Episode 0 (as checked before), else 0. @param {number} mediaId */
export function getZeroOffsetForMedia (mediaId) {
  return zeroOffsets[String(Number(mediaId))]?.offset === 1 ? 1 : 0
}

const isOffline = () => Boolean(String(status?.value || '').match(/offline/i))

/**
 * Check once (again after 30 days, online) whether a show numbers from Episode 0. Only hydrated show data counts; an
 * answer of "no" is kept only when the episode mappings were really read.
 * @param {any} media
 * @returns {Promise<0 | 1>}
 */
export function ensureZeroOffsetForMedia (media) {
  const id = Number(media?.id)
  if (!Number.isInteger(id) || id <= 0) return Promise.resolve(0)
  const rec = zeroOffsets[String(id)]
  const fresh = rec && Date.now() - (Number(rec.checkedAt) || 0) < ZERO_OFFSET_TTL_MS
  if (fresh || isOffline() || !(Number(media?.cachedAt) > 0 && Array.isArray(media.streamingEpisodes))) {
    return Promise.resolve(rec?.offset === 1 ? 1 : 0)
  }
  if (zeroInflight.has(id)) return zeroInflight.get(id)
  const job = (async () => {
    try {
      const mappings = await getAniMappings(media).catch(() => null)
      const zero = await hasZeroEpisode(media, mappings || undefined)
      let next = null
      if (zero) next = { offset: 1, checkedAt: Date.now() }
      else if (mappings && Object.keys(mappings).length > 0) next = { offset: 0, checkedAt: Date.now() }
      if (next) {
        const changed = (rec?.offset ?? null) !== next.offset
        zeroOffsets = { ...zeroOffsets, [String(id)]: next }
        writeJson(ZERO_OFFSETS_KEY, zeroOffsets)
        if (changed) {
          bumpWatchCalendarVersion()
          scheduleRemindersHook('zero')
        }
        return next.offset
      }
    } catch (err) {
      console.warn('[watchCalendar] Episode 0 check failed', id, err?.message || err)
    } finally {
      zeroInflight.delete(id)
    }
    return rec?.offset === 1 ? 1 : 0
  })()
  zeroInflight.set(id, job)
  return job
}

// ---------------------------------------------------------------------------------------------------------------------
// Hydration
// ---------------------------------------------------------------------------------------------------------------------

/** Shows AniList's batched lookup did not return (adult titles); each gets one single lookup per session. */
const unhydratableIds = new Set()
const hydrateTriedAt = new Map()
let hydrating = null

function needsHydration (plan) {
  const cached = mediaCache?.value?.[plan.mediaId]
  if (!(Number(cached?.cachedAt) > 0)) return true
  if ((cached.status === 'RELEASING' || cached.status === 'NOT_YET_RELEASED') && !cached.airingSchedule) return true
  if (zeroOffsets[String(plan.mediaId)] == null && !Array.isArray(cached.streamingEpisodes)) return true
  return false
}

/**
 * Fetch show data for scheduled shows that lack it (missing, without air dates, or without what the Episode 0 check
 * needs), 50 at a time. Never blocks a card: they draw from stored metadata meanwhile.
 * @returns {Promise<number>} how many shows were asked for
 */
export function hydrateScheduledMedia () {
  if (hydrating) return hydrating
  hydrating = (async () => {
    if (isOffline()) return 0
    const now = Date.now()
    const ids = [...new Set(allPlans().filter(needsHydration).map((p) => p.mediaId))]
      .filter((id) => now - (hydrateTriedAt.get(id) || 0) > HYDRATE_RETRY_MS)
    if (!ids.length) return 0
    for (const id of ids) hydrateTriedAt.set(id, now)
    for (let i = 0; i < ids.length; i += HYDRATE_BATCH) {
      const chunk = ids.slice(i, i + HYDRATE_BATCH)
      let found = new Set()
      try {
        const res = await anilistClient.searchAllIDS({ id: chunk, anyRating: true, page: 1, perPage: HYDRATE_BATCH })
        found = new Set((res?.data?.Page?.media || []).map((m) => Number(m?.id)))
      } catch (err) {
        console.warn('[watchCalendar] show data lookup failed', err?.message || err)
        continue
      }
      for (const id of chunk) {
        if (found.has(id) || unhydratableIds.has(id)) continue
        unhydratableIds.add(id)
        try {
          await cache.requestMedia(id)
        } catch {}
      }
    }
    ensureLocalListInMediaCache(ids)
    for (const id of ids) {
      const media = mediaCache?.value?.[id]
      if (media) ensureZeroOffsetForMedia(media).catch(() => {})
    }
    bumpWatchCalendarVersion()
    return ids.length
  })().finally(() => { hydrating = null })
  return hydrating
}

// ---------------------------------------------------------------------------------------------------------------------
// Local-only watcher memory
// ---------------------------------------------------------------------------------------------------------------------

/** The last list progress seen for a schedule under an account. */
export function getSeenProgress (accountKey, planId) {
  const v = seenProgress[accountKey]?.[planId]
  return Number.isFinite(Number(v)) ? Number(v) : null
}

export function setSeenProgress (accountKey, planId, progress) {
  if (!accountKey || !planId || !Number.isFinite(Number(progress))) return
  if (seenProgress[accountKey]?.[planId] === Number(progress)) return
  seenProgress = { ...seenProgress, [accountKey]: { ...(seenProgress[accountKey] || {}), [planId]: Number(progress) } }
  writeJson(SEEN_PROGRESS_KEY, seenProgress)
}

/** The furthest playback share seen per list episode of a show. @returns {Record<string, number>} */
export function getSeenRatios (mediaId) {
  return { ...(seenRatios[String(Number(mediaId))] || {}) }
}

export function setSeenRatio (mediaId, episode, ratio) {
  const id = String(Number(mediaId))
  const ep = String(Number(episode))
  const r = Math.max(0, Math.min(1, Number(ratio) || 0))
  if (seenRatios[id]?.[ep] === r) return
  seenRatios = { ...seenRatios, [id]: { ...(seenRatios[id] || {}), [ep]: r } }
  writeJson(SEEN_RATIOS_KEY, seenRatios)
}

/**
 * Forget the playback shares seen for shows whose progress was reset (a rewatch), so watching them again counts.
 * LAN resets arrive without `onAnimeProgressReset`, so `lanSync/client.js` calls this with the resets it merged.
 * @param {Record<string, number> | number[] | null | undefined} resets show id -> reset time, or a list of show ids
 * @returns {number} how many shows were cleared
 */
const resetGen = new Map()

export function clearSeenEpisodeRatiosForResets (resets) {
  const ids = Array.isArray(resets) ? resets.map(String) : Object.keys(resets || {})
  let cleared = 0
  const next = { ...seenRatios }
  for (const raw of ids) {
    const id = String(Number(raw))
    resetGen.set(id, (resetGen.get(id) || 0) + 1)
    if (next[id]) {
      delete next[id]
      cleared++
    }
  }
  if (cleared) {
    seenRatios = next
    writeJson(SEEN_RATIOS_KEY, seenRatios)
  }
  return cleared
}

/** The share of an episode a playback record reached. */
function ratioOf (rec) {
  const dur = Number(rec?.safeduration ?? rec?.duration)
  if (!(dur > 0)) return 0
  const r = rec.ratio != null ? Number(rec.ratio) : Number(rec.currentTime) / dur
  return Number.isFinite(r) ? Math.max(0, Math.min(1, r)) : 0
}

/**
 * A show's playback records keyed by list episode (the player numbers Episode 0 shows from 0), newest per episode.
 * @returns {Record<number, any>}
 */
function progressRecordsOf (mediaId, zeroOffset = getZeroOffsetForMedia(mediaId)) {
  const id = Number(mediaId)
  const out = {}
  let all = []
  try {
    all = getAllAnimeProgress() || []
  } catch {}
  for (const rec of all) {
    if (Number(rec?.mediaId) !== id || rec?.episode == null || rec.episode === '') continue
    const ep = Number(rec.episode)
    if (!Number.isFinite(ep)) continue
    const listEp = ep + (zeroOffset === 1 ? 1 : 0)
    if (listEp < 1) continue
    const prev = out[listEp]
    if (!prev || (Number(rec.updatedAt) || 0) > (Number(prev.updatedAt) || 0)) out[listEp] = rec
  }
  return out
}

/** Raise the seen shares of some list episodes (they only go up until a reset clears the show). */
function raiseSeenRatios (mediaId, pairs) {
  const id = String(Number(mediaId))
  const cur = seenRatios[id] || {}
  let next = null
  for (const [ep, ratio] of pairs) {
    const key = String(Number(ep))
    const r = Math.max(0, Math.min(1, Number(ratio) || 0))
    if (cur[key] != null && Number(cur[key]) >= r) continue
    next = next || { ...cur }
    next[key] = r
  }
  if (!next) return false
  seenRatios = { ...seenRatios, [id]: next }
  writeJson(SEEN_RATIOS_KEY, seenRatios)
  return true
}

/**
 * Remember how far every episode of a show was already watched, so only playback that newly crosses the threshold
 * counts (run when a schedule is created, its next episode edited or restored, a schedule arrives over LAN, and at start).
 * @returns {boolean} whether anything changed
 */
export function seedSeenEpisodeRatios (mediaId) {
  const recs = progressRecordsOf(mediaId)
  return raiseSeenRatios(mediaId, Object.entries(recs).map(([ep, rec]) => [ep, ratioOf(rec)]))
}

/** A `'list'` schedule's first look at its list progress (so the list watcher compares against something). */
function seedListSeenProgress (plan) {
  const owner = activeOwner()
  if (!plan || plan.progressMode !== 'list' || !owner || plan.owner !== owner) return
  if (getSeenProgress(owner, plan.id) != null) return
  const entry = liveListEntryOf(plan.mediaId)
  if (entry?.status) setSeenProgress(owner, plan.id, Number(entry.progress) || 0)
}

/** Seed what the watchers compare against for one schedule. */
function seedWatchersFor (plan) {
  if (!plan) return
  if (plan.progressMode === 'plan') seedSeenEpisodeRatios(plan.mediaId)
  else seedListSeenProgress(plan)
}

// ---------------------------------------------------------------------------------------------------------------------
// Editing
// ---------------------------------------------------------------------------------------------------------------------

const titleOf = (plan) => {
  const media = mediaCache?.value?.[plan?.mediaId]
  const t = media?.title || plan?.meta?.title || {}
  return t.userPreferred || t.english || t.romaji || ''
}

function notify (title, plan, undo) {
  const description = titleOf(plan) || undefined
  try {
    toast.success(title, {
      description,
      ...(undo ? { action: { label: 'Undo', onClick: () => { undo() } } } : {})
    })
  } catch {}
}

/** The time stamped on one exception register. */
const exStamp = (plan, key, now = Date.now()) => nextFieldTimestamp(plan, plan.exceptions?.[key]?.updatedAt, now)

/**
 * Restore an exception to what it was before an action (or open the slot again when there was none), stamped newer than
 * the action so every device takes it.
 */
function restoreException (planId, key, prevEx, stampedTs) {
  const plan = state.plans[planId]
  if (!plan) return false
  return commit(withPlan({ ...plan, exceptions: { ...plan.exceptions, [key]: restoredException(plan, key, prevEx, stampedTs) } }))
}

/**
 * Weekly schedules saved with the day of the one-time session they were made from as their start show from today on. Told apart by
 * what only that edit left: edited since they were made, with a start after the day they were made (a new weekly schedule starts
 * that day, and the editor sets none later than the day after the edit: `settleEditedDays`). Stamped just past the last edit, so a later one on another device still wins.
 */
function startHeldBackWeeklies (now = Date.now()) {
  const todayKey = localDateKey(now)
  const plans = { ...state.plans }
  let changed = false
  for (const plan of allPlans()) {
    if (plan.kind !== 'weekly' || !(plan.startDate > todayKey) || !(plan.startDate > localDateKey(plan.createdAt)) || !(plan.updatedAt > plan.createdAt)) continue
    if (plan.startDate <= addDaysToKey(localDateKey(plan.updatedAt), 1)) continue
    plans[plan.id] = { ...plan, startDate: todayKey, updatedAt: nextPlanTimestamp(plan, 0) }
    changed = true
  }
  if (changed) commit({ ...state, plans }, 'local', { isByItself: true })
}

/** The exception an Undo writes back: the earlier one (or an open slot), stamped newer than the action it undoes. */
function restoredException (plan, key, prevEx, stampedTs, now = Date.now()) {
  const updatedAt = Math.max(now, plan.createdAt + 1, (Number(stampedTs) || 0) + 1, (Number(plan.exceptions?.[key]?.updatedAt) || 0) + 1)
  return prevEx ? { ...prevEx, updatedAt } : { action: 'cleared', updatedAt }
}

/**
 * Add a schedule, or save changes to one. One schedule per show per account: adding a show the account already
 * schedules edits that schedule.
 * @param {{
 *   id?: string, mediaId?: number, media?: any, kind: 'weekly' | 'once', weekdays?: number[], date?: string,
 *   time?: string | null, episodesPerSession?: number | null, progressMode: 'list' | 'plan', nextEpisode?: number,
 *   startDate?: string, group?: boolean
 * }} input
 * @param {{ now?: number, quiet?: boolean }} [o]
 * @returns {{ ok: boolean, plan?: any, created?: boolean, reason?: string }}
 */
export function saveWatchPlan (input, { now = Date.now(), quiet = false } = {}) {
  const owner = activeOwner()
  if (!owner) return { ok: false, reason: 'loading' }
  const mediaId = Number(input?.mediaId ?? input?.media?.id)
  if (!Number.isInteger(mediaId) || mediaId <= 0) return { ok: false, reason: 'media' }
  const media = input.media || mediaCache?.value?.[mediaId] || null
  const existing = (input.id && state.plans[input.id]) || state.plans[`${owner}:${mediaId}`] || Object.values(state.plans).find((p) => p.owner === owner && p.mediaId === mediaId) || null
  const time = input.time == null ? null : (isTimeString(input.time) ? input.time : null)
  const core = {
    kind: input.kind === 'once' ? 'once' : 'weekly',
    time,
    episodesPerSession: input.episodesPerSession === null
      ? null
      : Math.max(1, Math.min(MAX_EPISODES_PER_SESSION, Math.floor(Number(input.episodesPerSession) || 1))),
    progressMode: input.progressMode === 'plan' ? 'plan' : 'list'
  }
  if (core.kind === 'weekly') core.weekdays = [...new Set((input.weekdays || []).map(Number))].filter((d) => d >= 1 && d <= 7).sort((a, b) => a - b)
  else core.date = input.date
  if (core.kind === 'weekly' && !core.weekdays.length) return { ok: false, reason: 'weekdays' }
  if (core.kind === 'once' && !isDateKey(core.date)) return { ok: false, reason: 'date' }
  const meta = extractMediaMeta(media) || existing?.meta || null

  let plan
  let created = false
  let nextChanged = false
  if (!existing) {
    const id = `${owner}:${mediaId}`
    const prevDel = Number(state.deleted[id]) || 0
    const ts = Math.max(now, prevDel + 1)
    plan = {
      id,
      mediaId,
      owner,
      ...core,
      startDate: isDateKey(input.startDate) ? input.startDate : (core.kind === 'once' ? core.date : localDateKey(now)),
      exceptions: {},
      meta,
      createdAt: ts,
      updatedAt: ts
    }
    if (input.group != null) {
      plan.group = Boolean(input.group)
      plan.groupUpdatedAt = ts
    }
    if (input.shared != null) {
      plan.shared = Boolean(input.shared)
      plan.sharedUpdatedAt = ts
    }
    if (core.progressMode === 'plan') {
      plan.nextEpisode = Math.max(1, Math.floor(Number(input.nextEpisode) || 1))
      plan.nextEpisodeUpdatedAt = ts
    }
    created = true
  } else {
    const stampTs = nextPlanTimestamp(existing, now)
    plan = {
      ...existing,
      ...core,
      ...(core.kind === 'weekly' ? { date: undefined } : { weekdays: undefined }),
      meta,
      updatedAt: stampTs
    }
    if (core.progressMode === 'plan') {
      const wanted = input.nextEpisode != null ? Math.max(1, Math.floor(Number(input.nextEpisode) || 1)) : null
      const switched = existing.progressMode !== 'plan'
      const fromList = switched ? ((Number(liveListEntryOf(mediaId)?.progress) || 0) + 1) : null
      const nextEp = wanted ?? fromList ?? existing.nextEpisode ?? 1
      if (switched || nextEp !== existing.nextEpisode) {
        nextChanged = true
        plan.nextEpisode = nextEp
        plan.nextEpisodeUpdatedAt = nextFieldTimestamp(existing, existing.nextEpisodeUpdatedAt, now)
        // Raising the next episode past a partly watched session finishes it.
        const exceptions = { ...plan.exceptions }
        for (const [key, ex] of Object.entries(exceptions)) {
          if (ex?.action === 'partial' && Number(ex.epEnd) > 0 && nextEp > Number(ex.epEnd)) {
            exceptions[key] = { ...ex, action: 'done', toTime: ex.toTime !== undefined ? ex.toTime : existing.time, updatedAt: nextFieldTimestamp(existing, ex.updatedAt, now) }
          }
        }
        plan.exceptions = exceptions
      }
    } else {
      delete plan.nextEpisode
      delete plan.nextEpisodeUpdatedAt
    }
    if (input.group != null) {
      const patch = ownerGroupPatch(existing, owner, input.group, now)
      if (patch) Object.assign(plan, patch)
    }
    if (input.shared != null) {
      const sp = ownerSharedPatch(existing, owner, input.shared, now)
      if (sp) Object.assign(plan, sp)
    }
    plan = settleEditedDays(existing, plan, { now, startDate: isDateKey(input.startDate) ? input.startDate : null })
    for (const k of ['date', 'weekdays']) if (plan[k] === undefined) delete plan[k]
  }

  const next = withPlan(plan)
  if (created) delete next.deleted[plan.id]
  if (!commit(next)) return NOT_SAVED
  if (!created && existing && conflictCoreSig(existing) !== conflictCoreSig(plan)) {
    markPlanDirty(plan.id, 'edit', existing.updatedAt, plan.updatedAt)
  }
  if (plan.progressMode === 'plan') {
    if (created || nextChanged) seedSeenEpisodeRatios(mediaId)
  } else {
    seedListSeenProgress(state.plans[plan.id])
  }
  if (!quiet) notify(created ? 'Added to calendar' : 'Schedule saved', plan)
  return { ok: true, plan: state.plans[plan.id], created }
}

/**
 * Remove a schedule (Undo puts it back with its sessions and keeps its creation time).
 * @returns {{ ok: boolean, undo?: () => boolean }}
 */
export function removeWatchPlan (planId, { now = Date.now(), quiet = false } = {}) {
  const plan = state.plans[planId]
  if (!plan) return { ok: false }
  const ts = deleteTimestamp(plan, now)
  const next = { ...state, plans: { ...state.plans }, deleted: { ...state.deleted, [planId]: ts } }
  delete next.plans[planId]
  if (!commit(next)) return NOT_SAVED
  markPlanDirty(planId, 'delete', plan.updatedAt, ts)
  const undo = () => {
    if (state.plans[planId]) return false
    const prevDel = Number(state.deleted[planId]) || ts
    const bump = Math.max(Date.now(), prevDel + 1)
    const exceptions = Object.fromEntries(Object.entries(plan.exceptions || {}).map(([k, ex]) => [k, { ...ex, updatedAt: Math.max(Number(ex.updatedAt) || 0, bump) }]))
    const restored = { ...plan, exceptions, updatedAt: bump }
    const after = withPlan(restored)
    delete after.deleted[planId]
    if (!commit(after)) return false
    markPlanDirty(planId, 'edit', prevDel, bump)
    seedWatchersFor(state.plans[planId])
    return true
  }
  if (!quiet) notify('Removed from calendar', plan, undo)
  return { ok: true, undo }
}

/**
 * Skip one session (an extra session is removed instead).
 * @returns {{ ok: boolean, undo?: () => boolean }}
 */
export function skipSession (planId, exKey, { now = Date.now(), quiet = false } = {}) {
  const plan = state.plans[planId]
  if (!plan || !/^(add:)?\d{4}-\d{2}-\d{2}$/.test(String(exKey))) return { ok: false }
  const prevEx = plan.exceptions?.[exKey] || null
  const updatedAt = exStamp(plan, exKey, now)
  const ex = exKey.startsWith('add:') ? { action: 'cleared', updatedAt } : { action: 'skip', updatedAt }
  if (!commit(withPlan({ ...plan, exceptions: { ...plan.exceptions, [exKey]: ex } }))) return NOT_SAVED
  const undo = () => restoreException(planId, exKey, prevEx, updatedAt)
  if (!quiet) notify('Session skipped', plan, undo)
  return { ok: true, undo }
}

/**
 * Move one session to another day (and time; `toTime` undefined keeps the schedule's time, null is "Anytime").
 * @returns {{ ok: boolean, reason?: string, undo?: () => boolean }}
 */
export function moveSession (planId, exKey, toDate, toTime = undefined, { now = Date.now(), quiet = false } = {}) {
  const plan = state.plans[planId]
  if (!plan || !isDateKey(toDate) || !/^(add:)?\d{4}-\d{2}-\d{2}$/.test(String(exKey))) return { ok: false, reason: 'invalid' }
  if (toTime !== undefined && toTime !== null && !isTimeString(toTime)) return { ok: false, reason: 'invalid' }
  if (isOccupiedDate(plan, toDate, { excludeKey: exKey })) return { ok: false, reason: 'occupied' }
  const prevEx = plan.exceptions?.[exKey] || null
  const exceptions = { ...plan.exceptions }
  const undoSteps = []
  if (exKey.startsWith('add:')) {
    const toKey = `add:${toDate}`
    const clearTs = exStamp(plan, exKey, now)
    const addTs = exStamp(plan, toKey, now)
    const prevTo = plan.exceptions?.[toKey] || null
    if (toKey !== exKey) exceptions[exKey] = { action: 'cleared', updatedAt: clearTs }
    exceptions[toKey] = {
      action: 'add',
      ...(toTime !== undefined ? { toTime } : (prevEx?.toTime !== undefined ? { toTime: prevEx.toTime } : {})),
      ...(prevEx?.episodes !== undefined ? { episodes: prevEx.episodes } : {}),
      updatedAt: Math.max(addTs, clearTs)
    }
    undoSteps.push([toKey, prevTo, exceptions[toKey].updatedAt])
    if (toKey !== exKey) undoSteps.push([exKey, prevEx, clearTs])
  } else {
    const updatedAt = exStamp(plan, exKey, now)
    exceptions[exKey] = toDate === exKey && toTime === undefined
      ? { action: 'cleared', updatedAt }
      : { action: 'move', toDate, ...(toTime !== undefined ? { toTime } : {}), updatedAt }
    undoSteps.push([exKey, prevEx, updatedAt])
  }
  if (!commit(withPlan({ ...plan, exceptions }))) return NOT_SAVED
  const undo = () => {
    const cur = state.plans[planId]
    if (!cur || !undoSteps.length) return false
    const nextEx = { ...cur.exceptions }
    for (const [key, prev, ts] of undoSteps) {
      const updatedAt = Math.max(Date.now(), cur.createdAt + 1, (Number(ts) || 0) + 1, (Number(cur.exceptions?.[key]?.updatedAt) || 0) + 1)
      nextEx[key] = prev ? { ...prev, updatedAt } : { action: 'cleared', updatedAt }
    }
    return commit(withPlan({ ...cur, exceptions: nextEx }))
  }
  if (!quiet) notify('Session moved', plan, undo)
  return { ok: true, undo }
}

/**
 * Add an extra session on a day the schedule has none.
 * @returns {{ ok: boolean, reason?: string, exKey?: string, undo?: () => boolean }}
 */
export function addExtraSession (planId, date, { time = undefined, episodes = undefined, now = Date.now(), quiet = false } = {}) {
  const plan = state.plans[planId]
  if (!plan || !isDateKey(date)) return { ok: false, reason: 'invalid' }
  if (time !== undefined && time !== null && !isTimeString(time)) return { ok: false, reason: 'invalid' }
  if (isOccupiedDate(plan, date)) return { ok: false, reason: 'occupied' }
  const key = `add:${date}`
  const prevEx = plan.exceptions?.[key] || null
  const updatedAt = exStamp(plan, key, now)
  const ex = {
    action: 'add',
    ...(time !== undefined ? { toTime: time } : {}),
    ...(episodes === null
      ? { episodes: null }
      : Number(episodes) > 0
        ? { episodes: Math.max(1, Math.min(MAX_EPISODES_PER_SESSION, Math.floor(Number(episodes)))) }
        : {}),
    updatedAt
  }
  if (!commit(withPlan({ ...plan, exceptions: { ...plan.exceptions, [key]: ex } }))) return NOT_SAVED
  const undo = () => restoreException(planId, key, prevEx, updatedAt)
  if (!quiet) notify('Session added', plan, undo)
  return { ok: true, exKey: key, undo }
}

/**
 * Move a signed-out schedule to the account signed in now (its id stays; Undo moves it back).
 * @returns {{ ok: boolean, undo?: () => boolean }}
 */
export function rebindLocalPlan (planId, { now = Date.now(), quiet = false } = {}) {
  const plan = state.plans[planId]
  const owner = activeOwner()
  if (!plan || !canRebindLocalPlan(plan, allPlans(), owner)) return { ok: false }
  const updatedAt = nextPlanTimestamp(plan, now)
  if (!commit(withPlan({ ...plan, owner, updatedAt }))) return NOT_SAVED
  seedListSeenProgress(state.plans[planId])
  const undo = () => {
    const cur = state.plans[planId]
    if (!cur || cur.owner !== owner) return false
    return commit(withPlan({ ...cur, owner: 'local', updatedAt: nextPlanTimestamp(cur, Date.now()) }))
  }
  if (!quiet) notify('Now on your account', plan, undo)
  return { ok: true, undo }
}

/**
 * Move every signed-out (`owner === 'local'`) schedule that does not conflict with an existing account schedule
 * onto the signed-in account in one click, with a single Undo restoring all of them back to `'local'`.
 * @returns {{ ok: boolean, count: number, skipped: number, undo?: () => boolean }}
 */
export function rebindAllLocalPlans ({ now = Date.now(), quiet = false } = {}) {
  const owner = activeOwner()
  if (!owner || owner === 'local') return { ok: false, count: 0, skipped: 0 }
  const plans = allPlans()
  const localOnes = plans.filter((p) => p.owner === 'local')
  const movable = localOnes.filter((p) => canRebindLocalPlan(p, plans, owner))
  const skipped = localOnes.length - movable.length
  if (!movable.length) return { ok: false, count: 0, skipped }
  const nextPlans = { ...state.plans }
  const movedIds = []
  for (const plan of movable) {
    const updatedAt = nextPlanTimestamp(plan, now)
    nextPlans[plan.id] = { ...plan, owner, updatedAt }
    movedIds.push(plan.id)
  }
  if (!commit({ ...state, plans: nextPlans, deleted: { ...state.deleted } })) return { ...NOT_SAVED, count: 0, skipped }
  for (const id of movedIds) seedListSeenProgress(state.plans[id])
  const undo = () => {
    const curPlans = { ...state.plans }
    let restored = 0
    for (const id of movedIds) {
      const cur = curPlans[id]
      if (!cur || cur.owner !== owner) continue
      curPlans[id] = { ...cur, owner: 'local', updatedAt: nextPlanTimestamp(cur, Date.now()) }
      restored++
    }
    if (!restored) return false
    return commit({ ...state, plans: curPlans, deleted: { ...state.deleted } })
  }
  if (!quiet) {
    try {
      toast.success(
        movedIds.length === 1 ? 'Moved 1 schedule to your account' : `Moved ${movedIds.length} schedules to your account`,
        {
          description: skipped ? `${skipped} kept as signed-out (already scheduled on your account)` : undefined,
          action: { label: 'Undo', onClick: () => { undo() } }
        }
      )
    } catch {}
  }
  return { ok: true, count: movedIds.length, skipped, undo }
}

/**
 * Write the owner-only `group` register from what the show's note says now (never bumps the schedule's core stamp).
 * @returns {boolean} whether it changed
 */
export function observePlanGroup (planId, nextGroup, { now = Date.now() } = {}) {
  const plan = state.plans[planId]
  const patch = ownerGroupPatch(plan, activeOwner(), nextGroup, now)
  if (!patch) return false
  return commit(withPlan({ ...plan, ...patch }), 'local', { isByItself: true })
}

/** Stamp one exception on a schedule (watchers and "Mark session watched"). */
export function stampException (planId, exKey, exception, { source = 'local' } = {}) {
  const plan = state.plans[planId]
  if (!plan || !exception) return false
  return commit(withPlan({ ...plan, exceptions: { ...plan.exceptions, [exKey]: exception } }), source, { isByItself: true })
}

// ---------------------------------------------------------------------------------------------------------------------
// Playback watcher ('plan' schedules)
// ---------------------------------------------------------------------------------------------------------------------

/** How many sessions one merge of playback from another device may advance a schedule. */
const MERGE_SCAN_LIMIT = 12

/** Whether watching on this device moves a `'plan'` schedule on (its own account's, shared group plans, or any while signed out). */
function isPlaybackEligible (plan, owner = activeOwner()) {
  return Boolean(plan && plan.progressMode === 'plan' && (plan.shared === true || (owner && (owner === plan.owner || owner === 'local'))))
}

/** Whether a schedule is watched together: the note's "With …" people when this device has the note, else the schedule's flag. */
function isGroupPlan (plan, media) {
  let note = ''
  try {
    note = String(liveNoteOf(media) || '')
  } catch {}
  return note.trim() ? parseAnimeNote(note).people.length > 0 : Boolean(plan?.group)
}

/** The Episode 0 offset for a watch event, checked first when it was never checked and the device is online. */
async function zeroOffsetForWatch (mediaId) {
  if (zeroOffsets[String(mediaId)] == null && !isOffline()) {
    const media = mediaCache?.value?.[mediaId]
    if (media) {
      try {
        return await ensureZeroOffsetForMedia(media)
      } catch {}
    }
  }
  return getZeroOffsetForMedia(mediaId)
}

/** Write one playback match: the session's mark and the next episode, in one change. */
function applyPlaybackMatch (planId, { nextEpisode, exceptions }, eventMs) {
  const plan = state.plans[planId]
  if (!plan) return false
  const ep = Math.max(Number(plan.nextEpisode) || 1, Number(nextEpisode) || 1)
  if (ep === plan.nextEpisode && exceptions === plan.exceptions) return false
  return commit(withPlan({ ...plan, exceptions, nextEpisode: ep, nextEpisodeUpdatedAt: nextFieldTimestamp(plan, plan.nextEpisodeUpdatedAt, eventMs) }), 'local', { isByItself: true })
}

const withStamp = (exceptions, stamp) => (stamp ? { ...(exceptions || {}), [stamp.exKey]: stamp.exception } : exceptions)

/** Expand a playback record's episode or multi-episode `episodeRange` (`{ first, last }`) into raw episode numbers. */
function rawEpisodesFromRecord (record) {
  const range = record?.episodeRange
  const first = Number(range?.first)
  const last = Number(range?.last)
  if (Number.isInteger(first) && Number.isInteger(last) && first >= 0 && last > first && last - first < MAX_EPISODES_PER_SESSION) {
    const eps = []
    for (let e = first; e <= last; e++) eps.push(e)
    return eps
  }
  if (record?.episode != null && record.episode !== '' && Number.isFinite(Number(record.episode))) {
    return [Number(record.episode)]
  }
  return []
}

/** One playback save on this device (supports single episodes, joined `episodeRange` files, and unmatched local files). */
async function handleProgressSaved (record) {
  let mediaId = Number(record?.mediaId)
  let rawEps = rawEpisodesFromRecord(record)
  if (!Number.isInteger(mediaId) || mediaId <= 0 || !rawEps.length) {
    const eligible = allPlans().filter((p) => isPlaybackEligible(p))
    const unmatched = matchUnmatchedTitleToPlan(record, eligible, resolveCalendarMedia)
    if (!unmatched) return
    mediaId = unmatched.mediaId
    rawEps = unmatched.episodeRange
      ? rawEpisodesFromRecord({ episodeRange: unmatched.episodeRange })
      : [unmatched.episode]
  }
  if (!allPlans().some((p) => p.mediaId === mediaId && isPlaybackEligible(p))) return
  const gen = resetGen.get(String(mediaId)) || 0
  const z = await zeroOffsetForWatch(mediaId)
  if ((resetGen.get(String(mediaId)) || 0) !== gen) return
  const eventMs = Number(record.updatedAt) || Date.now()
  const listEps = rawEps.map((e) => e + z).filter((e) => e >= 1)
  if (!listEps.length) return
  const records = progressRecordsOf(mediaId, z)
  for (const listEp of listEps) {
    if (!records[listEp] || (Number(records[listEp].updatedAt) || 0) < eventMs) {
      records[listEp] = { ...record, mediaId, episode: listEp - z, updatedAt: eventMs }
    }
  }
  const threshold = playbackThreshold(settings?.value?.playerAutocompleteThreshold)
  const seen = getSeenRatios(mediaId)
  const owner = activeOwner()
  for (const plan of allPlans()) {
    if (plan.mediaId !== mediaId || !isPlaybackEligible(plan, owner)) continue
    let work = plan
    for (const listEp of listEps) {
      const media = resolveCalendarMedia(work)
      const res = matchPlaybackToSession({ plan: work, media, eventMs, episode: listEp, records, seenRatios: seen, threshold, isGroup: isGroupPlan(work, media) })
      if (res) {
        applyPlaybackMatch(work.id, { nextEpisode: res.nextEpisode, exceptions: withStamp(work.exceptions, res.stamp) }, eventMs)
        work = state.plans[work.id] || work
      }
    }
  }
  // Only after the match: the share seen before this save decides whether it newly crossed the threshold.
  if ((resetGen.get(String(mediaId)) || 0) === gen) {
    const ratio = ratioOf(record)
    raiseSeenRatios(mediaId, listEps.map((ep) => [ep, ratio]))
  }
}

/** Playback merged from another device: walk each schedule forward over what was watched there, at most 12 sessions. */
async function handleProgressMerged () {
  const threshold = playbackThreshold(settings?.value?.playerAutocompleteThreshold)
  const touched = new Set()
  for (const { id: planId, mediaId } of allPlans().filter((p) => isPlaybackEligible(p))) {
    const z = await zeroOffsetForWatch(mediaId)
    const plan = state.plans[planId]
    if (!isPlaybackEligible(plan)) continue
    touched.add(mediaId)
    const records = progressRecordsOf(mediaId, z)
    const seen = getSeenRatios(mediaId)
    const media = resolveCalendarMedia(plan)
    const isGroup = isGroupPlan(plan, media)
    const initialFloor = Math.max(Number(plan.createdAt) || 0, Number(plan.nextEpisodeUpdatedAt) || 0)
    let work = plan
    let lastEventMs = 0
    for (let i = 0; i < MERGE_SCAN_LIMIT; i++) {
      const ep = Math.max(1, Number(work.nextEpisode) || 1)
      const rec = records[ep]
      if (!rec) break
      const eventMs = Number(rec.updatedAt) || 0
      const res = matchPlaybackToSession({ plan: work, media, eventMs, episode: ep, records, seenRatios: seen, threshold, isGroup, floorMs: initialFloor })
      if (!res || !(res.nextEpisode > ep)) break
      work = { ...work, nextEpisode: res.nextEpisode, exceptions: withStamp(work.exceptions, res.stamp) }
      lastEventMs = Math.max(lastEventMs, eventMs, ...res.matched.map((e) => Number(records[e]?.updatedAt) || 0))
    }
    if (work !== plan) applyPlaybackMatch(planId, { nextEpisode: work.nextEpisode, exceptions: work.exceptions }, lastEventMs)
  }
  for (const mediaId of touched) seedSeenEpisodeRatios(mediaId)
}

let playbackQueue = Promise.resolve()

/** Playback events are handled one at a time, in order (the Episode 0 check may wait on the network). */
function enqueuePlayback (job) {
  const run = playbackQueue.then(job).catch((err) => console.warn('[watchCalendar] playback watcher failed', err?.message || err))
  playbackQueue = run
  return run
}

/** Resolves once every playback event seen so far was handled (tests, and callers that read right after playback). */
export function playbackWatcherIdle () {
  return playbackQueue
}

// ---------------------------------------------------------------------------------------------------------------------
// Fresh list reads
// ---------------------------------------------------------------------------------------------------------------------

const MAL_LIST_FIELDS = 'my_list_status{status,score,num_episodes_watched,is_rewatching,updated_at,num_times_rewatched,start_date,finish_date,comments}'

/**
 * The show's list entry read fresh from the list's site (this device's list when signed out), never from the show data.
 * @param {any} media @param {any} [plan]
 * @returns {Promise<{ ok: true, entry: any | null } | { ok: false, reason: string }>} `entry` null: confirmed not on the list
 */
export async function fetchFreshListEntry (media, plan = null) {
  const id = Number(media?.id ?? plan?.mediaId)
  if (!Number.isInteger(id) || id <= 0) return { ok: false, reason: 'media' }
  if (!Helper.isAuthorized()) {
    const local = localList.get(id)
    return { ok: true, entry: local ? attachLocalListEntry({ id }, local).mediaListEntry : null }
  }
  if (Helper.isAniAuth()) {
    try {
      if (anilistClient.tokenDropped?.()) return { ok: false, reason: 'signin' }
    } catch {}
    let res
    try {
      res = await anilistClient.listEntry({ id })
    } catch {
      return { ok: false, reason: 'network' }
    }
    if (!(res?.data && 'MediaList' in res.data) || res?.errors?.length) return { ok: false, reason: 'network' }
    return { ok: true, entry: res.data.MediaList || null }
  }
  if (Helper.isMalAuth()) {
    let idMal = Number(media?.idMal) || Number(mediaCache?.value?.[id]?.idMal) || 0
    if (!idMal && !(Number(mediaCache?.value?.[id]?.cachedAt) > 0) && !isOffline()) {
      try {
        const loaded = await cache.requestMedia(id)
        idMal = Number(loaded?.idMal) || 0
      } catch {}
      idMal = idMal || Number(mediaCache?.value?.[id]?.idMal) || 0
    }
    if (!idMal) {
      // A loaded show without a MyAnimeList id is AniList-only: it cannot be on the MyAnimeList list.
      const hydrated = Number(mediaCache?.value?.[id]?.cachedAt) > 0 || Number(media?.cachedAt) > 0
      return hydrated ? { ok: true, entry: null } : { ok: false, reason: 'media' }
    }
    let res
    try {
      res = await malClient.malRequest({ type: 'GET', path: `anime/${idMal}?fields=${MAL_LIST_FIELDS}` })
    } catch {
      return { ok: false, reason: 'network' }
    }
    if (Number(res?.id) !== idMal) return { ok: false, reason: 'network' }
    return { ok: true, entry: normalizeMalListStatus(res.my_list_status) }
  }
  return { ok: false, reason: 'account' }
}

const hasCachedMedia = (id) => Boolean(mediaCache?.value?.[id])
const isHydrated = (id) => Number(mediaCache?.value?.[id]?.cachedAt) > 0

/** Put a list entry on the show data when the show data is there (signed out: copy this device's list onto it). */
function patchCachedListEntry (id, entry) {
  if (!Helper.isAuthorized()) {
    ensureLocalListInMediaCache([id])
    return
  }
  if (!hasCachedMedia(id)) return
  mediaCache.update((cur) => (cur?.[id] ? { ...cur, [id]: { ...cur[id], mediaListEntry: entry } } : cur))
}

/** Remove show data a list write added while the show was not loaded (it would stand in for the real show data). */
function dropUnhydratedStub (id, presentBefore) {
  if (presentBefore || !hasCachedMedia(id) || isHydrated(id)) return false
  mediaCache.update((cur) => {
    if (!cur?.[id]) return cur
    const next = { ...cur }
    delete next[id]
    return next
  })
  return true
}

function toastError (title, description) {
  try {
    toast.error(title, { description, duration: 5_000 })
  } catch {}
}

function toastInfo (title, description) {
  try {
    toast.info(title, { description })
  } catch {}
}

/**
 * Save a show's in-app note from the calendar. In-app notes are kept locally in Shiro,
 * completely separate from AniList/MAL/LocalList list-entry notes, so saving never alters
 * remote list entries or blocks when offline.
 * @param {any} resolvedMedia @param {string} nextNote
 * @returns {Promise<{ ok: boolean, notes?: string, reason?: string }>}
 */
export async function syncFreshEntryForNoteSave (resolvedMedia, nextNote) {
  const id = Number(resolvedMedia?.id)
  if (!Number.isInteger(id) || id <= 0) return { ok: false, reason: 'media' }
  return (await saveAnimeNote(resolvedMedia, nextNote)) || { ok: false }
}

// ---------------------------------------------------------------------------------------------------------------------
// "Mark session watched"
// ---------------------------------------------------------------------------------------------------------------------

/** Schedules being marked right now: the list watcher leaves them alone meanwhile. */
const markingPlanIds = new Set()

/** Whether a schedule is being marked right now (the card shows it busy). */
export function isMarkingPlan (planId) {
  return markingPlanIds.has(planId)
}

/**
 * Whether a card offers "Mark session watched" now, and the side label when it is greyed out.
 * @param {any} entry a projected card
 * @param {Parameters<typeof coreMarkActionState>[1]} [opts] defaults to this device's account, connection and lists
 */
export function markActionState (entry, opts = {}) {
  const viewer = Helper.isAniAuth() ? anilistClient.userID?.viewer?.data?.Viewer?.id : malClient.userID?.viewer?.data?.Viewer?.id
  return coreMarkActionState(entry, {
    activeOwner: activeOwner(),
    signedIn: Boolean(Helper.isAuthorized()),
    isAniAuth: Boolean(Helper.isAniAuth()),
    viewerId: viewer ?? null,
    aniListsReady: Boolean(aniListsReady.value),
    offline: isOffline(),
    ...opts
  })
}

/** The 'done' mark for a slot (a partly watched session keeps where it started). */
function doneExceptionFor (plan, exKey, epStart, epEnd, now) {
  const prevEx = plan.exceptions?.[exKey] || null
  const start = prevEx?.action === 'partial' && Number(prevEx.epStart) > 0 ? Math.min(Number(prevEx.epStart), epStart) : epStart
  return { ...carrySlotMeta(prevEx, exKey, 'done', plan), epStart: start, epEnd, updatedAt: exStamp(plan, exKey, now) }
}

/** Mark the schedule only (`'plan'` schedules, or a `'list'` one whose show left the list, which becomes `'plan'`). */
function markPlanOnly (plan, exKey, epStart, epEnd, { now, quiet, fromList = false }) {
  const prevEx = plan.exceptions?.[exKey] || null
  const ex = doneExceptionFor(plan, exKey, epStart, epEnd, now)
  const marked = {
    ...plan,
    exceptions: { ...plan.exceptions, [exKey]: ex },
    nextEpisode: epEnd + 1,
    nextEpisodeUpdatedAt: nextFieldTimestamp(plan, plan.nextEpisodeUpdatedAt, now)
  }
  if (fromList) {
    marked.progressMode = 'plan'
    marked.updatedAt = nextPlanTimestamp(plan, now)
  }
  if (!commit(withPlan(marked))) return NOT_SAVED
  seedSeenEpisodeRatios(plan.mediaId)
  const prevNext = Math.max(1, Number(plan.nextEpisode) || 1)
  const undo = () => {
    const cur = state.plans[plan.id]
    if (!cur) return false
    const t = Date.now()
    const back = { ...cur, exceptions: { ...cur.exceptions, [exKey]: restoredException(cur, exKey, prevEx, ex.updatedAt, t) } }
    if (fromList) {
      back.progressMode = 'list'
      delete back.nextEpisode
      delete back.nextEpisodeUpdatedAt
      back.updatedAt = nextPlanTimestamp(cur, t)
    } else {
      back.nextEpisode = prevNext
      back.nextEpisodeUpdatedAt = nextFieldTimestamp(cur, cur.nextEpisodeUpdatedAt, t)
    }
    if (!commit(withPlan(back))) return false
    seedWatchersFor(state.plans[plan.id])
    return true
  }
  if (!quiet) notify('Session watched', plan, undo)
  return { ok: true, mode: fromList ? 'switched' : 'plan', undo }
}

/**
 * Write a list entry with `setStatus`. A failure is checked against AniList first (the save may have gone through after
 * all); a real failure or a refusal puts the show data back as it was.
 * @returns {Promise<{ ok: boolean, res?: any }>}
 */
async function writeListEntry ({ id, media, status: nextStatus, payload, linked, rollbackEntry, confirm, presentBefore }) {
  let res = null
  let threw = false
  try {
    res = await setStatus(nextStatus, payload, media, linked)
  } catch (err) {
    threw = true
    console.warn('[watchCalendar] list write failed', err?.message || err)
  }
  if (!threw && res?.data?.SaveMediaListEntry && !res?.errors?.length && !res?.refusedBySite) return { ok: true, res }
  const isAni = Boolean(Helper.isAniAuth())
  if (isAni) {
    try {
      const live = await anilistClient.listEntry({ id })
      const entry = live?.data?.MediaList
      if (entry && !live?.errors?.length && confirm(entry)) {
        if (!dropUnhydratedStub(id, presentBefore)) patchCachedListEntry(id, entry)
        if (hasCachedMedia(id)) {
          try {
            await anilistClient.updateListEntry(id, entry)
          } catch {}
        }
        return { ok: true, res }
      }
    } catch {}
  }
  if (!dropUnhydratedStub(id, presentBefore)) patchCachedListEntry(id, rollbackEntry)
  if (isAni && hasCachedMedia(id)) {
    try {
      await anilistClient.updateListEntry(id, rollbackEntry)
    } catch {}
  }
  if (!res?.error) toastError('Could not update your list', 'Nothing was changed. Check your connection and try again.')
  return { ok: false, res }
}

/** After a list write: MyAnimeList answers without the comments, so the note read before is put back on the show data. */
function keepMalNote (id, notes) {
  if (!Helper.isMalAuth() || notes === undefined || !hasCachedMedia(id)) return
  mediaCache.update((cur) => (cur?.[id] ? { ...cur, [id]: { ...cur[id], mediaListEntry: { ...(cur[id].mediaListEntry || {}), notes } } } : cur))
}

/**
 * "Mark session watched" on a calendar card (the Section 5.6 contract). `'plan'` schedules mark the schedule; `'list'`
 * schedules read the list fresh and move it to the session's last episode, never backwards and never re-adding a show.
 * @param {string} planId @param {string} exKey @param {any} slot the projected card (`isMarkable`, `readyCount`, `epStart`, `epEnd`)
 * @param {{ now?: number, quiet?: boolean }} [o]
 * @returns {Promise<{ ok: boolean, reason?: string, mode?: string, undo?: () => boolean | Promise<boolean> }>}
 */
export async function markSessionWatched (planId, exKey, slot, { now = Date.now(), quiet = false } = {}) {
  const plan = state.plans[planId]
  const canMarkNow = Boolean(slot?.isMarkable) && Number(slot?.readyCount) > 0 && slot?.epStart != null
  const canMarkPast = !canMarkNow && Boolean(slot?.isPastMarkable) && Number(slot?.pastReadyCount ?? slot?.readyCount) > 0 && (slot?.pastEpStart ?? slot?.epStart) != null
  if (!plan || !slot || (!canMarkNow && !canMarkPast)) return { ok: false, reason: 'invalid' }
  if (!/^(add:)?\d{4}-\d{2}-\d{2}$/.test(String(exKey))) return { ok: false, reason: 'invalid' }
  if (markingPlanIds.has(planId)) return { ok: false, reason: 'busy' }
  const epStart = Number(canMarkNow ? slot.epStart : (slot.pastEpStart ?? slot.epStart))
  const epEnd = Number(canMarkNow ? (slot.epEnd ?? slot.epStart) : (slot.pastEpEnd ?? slot.pastEpStart ?? slot.epStart))
  if (plan.progressMode !== 'list') return markPlanOnly(plan, exKey, epStart, epEnd, { now, quiet })
  const gate = markActionState({ ...slot, plan })
  if (gate.disabled) return { ok: false, reason: gate.reason || 'disabled' }
  markingPlanIds.add(planId)
  try {
    return await markOnList(plan, exKey, epStart, epEnd, { now, quiet })
  } finally {
    markingPlanIds.delete(planId)
    bumpWatchCalendarVersion()
  }
}

/** A date asked to be cleared (a list keeps a date that is left out). */
const NO_DATE = Object.freeze({ year: null, month: null, day: null })

async function markOnList (plan, exKey, epStart, epEnd, { now, quiet }) {
  const id = plan.mediaId
  const owner = activeOwner()
  const isAni = Boolean(Helper.isAniAuth())
  const fresh = await fetchFreshListEntry(resolveCalendarMedia(plan), plan)
  if (!fresh.ok) {
    toastError('Could not read your list', 'Nothing was changed. Check your connection and try again.')
    return { ok: false, reason: 'read' }
  }
  const cur = state.plans[plan.id]
  if (!cur) return { ok: false, reason: 'invalid' }
  if (!fresh.entry || !fresh.entry.status) {
    patchCachedListEntry(id, null)
    return markPlanOnly(cur, exKey, epStart, epEnd, { now, quiet, fromList: true })
  }

  const presentBefore = hasCachedMedia(id)
  if (!isHydrated(id) && !isOffline()) {
    try {
      await cache.requestMedia(id)
    } catch {}
    if (!Helper.isAuthorized()) ensureLocalListInMediaCache([id])
  }
  const base = resolveCalendarMedia(state.plans[plan.id] || cur)
  const prevEntry = { ...(base?.mediaListEntry || {}), ...fresh.entry }
  const prevResolvedMedia = { ...base, mediaListEntry: prevEntry }
  const freshProgress = Math.max(0, Math.floor(Number(fresh.entry.progress) || 0))

  if (freshProgress + 1 < epStart) {
    patchCachedListEntry(id, prevEntry)
    setSeenProgress(owner, plan.id, freshProgress)
    bumpWatchCalendarVersion()
    toastInfo(`List is at Episode ${Math.max(0, freshProgress - getZeroOffsetForMedia(id))}; try again`, titleOf(cur) || undefined)
    return { ok: false, reason: 'behind' }
  }

  const stampDone = () => {
    const p = state.plans[plan.id]
    if (!p) return null
    const prevEx = p.exceptions?.[exKey] || null
    const ex = doneExceptionFor(p, exKey, epStart, epEnd, now)
    if (!commit(withPlan({ ...p, exceptions: { ...p.exceptions, [exKey]: ex } }))) return null
    return { prevEx, stampedTs: ex.updatedAt }
  }

  if (freshProgress >= epEnd) {
    // The list is already there (watched elsewhere): only the calendar is marked.
    patchCachedListEntry(id, prevEntry)
    setSeenProgress(owner, plan.id, freshProgress)
    const stamped = stampDone()
    const undo = () => (stamped ? restoreException(plan.id, exKey, stamped.prevEx, stamped.stampedTs) : false)
    if (!quiet && stamped) notify('Session watched', cur, undo)
    return { ok: true, mode: 'list', wrote: false, undo }
  }

  // The show's end, when it is known: the newest episode of a show without a count (paused between seasons, say) is none, as in playback.
  const maxEp = totalEpisodesOf(prevResolvedMedia, cur) || (isSingleSitting(prevResolvedMedia, cur) ? Math.max(1, getMediaMaxEp(prevResolvedMedia)) : 0)
  const { status: nextStatus, payload } = buildListStatusPayload({
    prevStatus: fresh.entry.status,
    prevRepeat: fresh.entry.repeat,
    epEnd,
    maxEp,
    mediaStatus: prevResolvedMedia.status,
    isAniAuth: isAni,
    scoreRaw: fresh.entry.scoreRaw
  })
  const wrote = await writeListEntry({ id, media: prevResolvedMedia, status: nextStatus, payload, rollbackEntry: prevEntry, confirm: (e) => Number(e?.progress) >= epEnd, presentBefore })
  if (!wrote.ok) return { ok: false, reason: 'write' }
  dropUnhydratedStub(id, presentBefore)
  keepMalNote(id, fresh.entry.notes)
  setSeenProgress(owner, plan.id, epEnd)
  const stamped = stampDone()

  const prevStatus = fresh.entry.status
  const prevProgress = freshProgress
  const aniScoreOverride = isAni && fresh.entry.scoreRaw != null ? { score: Number(fresh.entry.scoreRaw) } : {}
  const undo = async () => {
    if (markingPlanIds.has(plan.id)) return false
    markingPlanIds.add(plan.id)
    try {
      const now2 = state.plans[plan.id] || cur
      const live = await fetchFreshListEntry(resolveCalendarMedia(now2), now2)
      if (!live.ok) {
        toastError('Could not read your list', 'Undo did not change anything. Try again.')
        return false
      }
      const restoreCalendar = () => (stamped ? restoreException(plan.id, exKey, stamped.prevEx, stamped.stampedTs) : false)
      if (!live.entry || !live.entry.status) {
        patchCachedListEntry(id, null)
        restoreCalendar()
        toastInfo('Not on your list anymore; calendar restored', titleOf(cur) || undefined)
        return true
      }
      const liveProg = Math.max(0, Math.floor(Number(live.entry.progress) || 0))
      if (liveProg !== epEnd || live.entry.status !== nextStatus) {
        // List was changed since (moved ahead, rewound, or status changed): keep the newer list, restore calendar only.
        patchCachedListEntry(id, { ...(mediaCache?.value?.[id]?.mediaListEntry || {}), ...live.entry })
        setSeenProgress(activeOwner(), plan.id, liveProg)
        restoreCalendar()
        toastInfo(liveProg > epEnd ? 'List already moved ahead; calendar restored' : 'List changed since then; calendar restored', titleOf(cur) || undefined)
        return true
      }
      const presentBefore2 = hasCachedMedia(id)
      const base2 = resolveCalendarMedia(state.plans[plan.id] || cur)
      const undoEntry = { ...prevEntry, ...(!isAni && live.entry.score != null ? { score: live.entry.score } : {}) }
      const undoMedia = { ...base2, mediaListEntry: undoEntry }
      const scoreOverride = isAni && live.entry.scoreRaw != null ? { score: Number(live.entry.scoreRaw) } : aniScoreOverride
      const liveEntry = { ...(base2?.mediaListEntry || {}), ...live.entry }
      // The rewatch counted with the session, and the finish date it added, go back on the linked profiles too.
      const linked = { rewatchTakenBack: payload.repeat != null, takenBack: fresh.entry.completedAt?.year ? null : live.entry.completedAt }
      const back = await writeListEntry({ id, media: undoMedia, status: prevStatus, linked, payload: { episode: prevProgress, ...(payload.repeat != null ? { repeat: Number(fresh.entry.repeat) || 0 } : {}), ...scoreOverride, startedAt: fresh.entry.startedAt || NO_DATE, completedAt: fresh.entry.completedAt || NO_DATE }, rollbackEntry: liveEntry, confirm: (e) => Number(e?.progress) === prevProgress, presentBefore: presentBefore2 })
      if (!back.ok) return false
      dropUnhydratedStub(id, presentBefore2)
      keepMalNote(id, live.entry.notes)
      setSeenProgress(activeOwner(), plan.id, prevProgress)
      restoreCalendar()
      return true
    } finally {
      markingPlanIds.delete(plan.id)
      bumpWatchCalendarVersion()
    }
  }
  if (!quiet && stamped) notify('Session watched', cur, undo)
  return { ok: true, mode: 'list', wrote: true, undo }
}

// ---------------------------------------------------------------------------------------------------------------------
// List watcher ('list' schedules, forward only)
// ---------------------------------------------------------------------------------------------------------------------

/** A list entry's `updatedAt` (seconds on every list) in ms. */
function entryUpdatedMs (entry) {
  const s = Number(entry?.updatedAt)
  if (!(s > 0)) return null
  return s < 1e12 ? s * 1000 : s
}

/**
 * One observed list progress for a schedule: remember it, and mark the session it finished or partly watched.
 * @returns {boolean} whether a session was marked
 */
function observeListProgress (plan, entry, { source = 'local', owner = activeOwner(), nowMs = Date.now() } = {}) {
  if (!plan || plan.progressMode !== 'list' || !owner || plan.owner !== owner) return false
  const liveProgress = entry && entry.status ? Number(entry.progress) || 0 : null
  const res = listProgressTransition({
    plan,
    media: resolveCalendarMedia(plan),
    liveProgress,
    prevSeen: getSeenProgress(owner, plan.id),
    eventMs: entryUpdatedMs(entry) || nowMs,
    nowMs,
    activeOwner: owner,
    isMarking: markingPlanIds.has(plan.id),
    source
  })
  if (!res) return false
  setSeenProgress(owner, plan.id, res.lastSeen)
  if (!res.stamp) return false
  return stampException(plan.id, res.stamp.exKey, res.stamp.exception)
}

/** The show's note changed: the owner's schedule follows whether it names people ("With …"). */
function observeNotes () {
  const owner = activeOwner()
  if (!owner) return
  for (const plan of allPlans()) {
    if (plan.owner !== owner) continue
    const media = resolveCalendarMedia(plan)
    let note = ''
    try {
      note = String(liveNoteOf(media) || '')
    } catch {}
    // An unlisted show's note may live on another device only: an empty one here says nothing.
    if (!note.trim() && !media?.mediaListEntry?.status) continue
    observePlanGroup(plan.id, parseAnimeNote(note).people.length > 0)
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// LAN Library Sync
// ---------------------------------------------------------------------------------------------------------------------

/** The calendar as peers receive it, or null when empty. */
export function getWatchCalendarSnapshot () {
  return sanitizeWatchCalendar(state)
}

/**
 * Merge a calendar from another device.
 * @returns {boolean} whether anything here changed
 */
export function applyRemoteWatchCalendar (incoming) {
  const detected = detectWatchCalendarConflicts(state, incoming, Date.now(), dirtyPlans)
  const { watchCalendar, changed } = mergeWatchCalendars(state, incoming)
  // Not stored: nothing of it is taken over, and the next one brings it again.
  if (changed && !writeJson(CALENDAR_KEY, watchCalendar || emptyCalendar())) {
    tellNotSaved(NOT_SAVED_TITLE, { isByItself: true })
    return false
  }
  // Clear dirty flags for schedules reconciled with incoming remote state so later sequential edits don't false-conflict.
  const incomingIds = new Set([
    ...Object.keys(incoming?.plans || {}),
    ...Object.keys(incoming?.deleted || {})
  ])
  if (incomingIds.size && Object.keys(dirtyPlans).length) {
    const nextDirty = { ...dirtyPlans }
    let dirtyChanged = false
    for (const id of incomingIds) {
      if (nextDirty[id]) {
        delete nextDirty[id]
        dirtyChanged = true
      }
    }
    if (dirtyChanged) {
      dirtyPlans = nextDirty
      writeJson(DIRTY_PLANS_KEY, dirtyPlans)
    }
  }
  if (detected.length) {
    calendarConflicts.update((cur) => {
      const byId = new Map((cur || []).map((c) => [c.planId, c]))
      for (const c of detected) byId.set(c.planId, c)
      return [...byId.values()]
    })
  }
  if (!changed) return false
  state = watchCalendar || emptyCalendar()
  // Schedules that arrived: playback already watched on this device must not count as a new watch.
  for (const id of Object.keys(incoming?.plans || {})) seedWatchersFor(state.plans[id])
  publish()
  bumpWatchCalendarVersion()
  emit('remote')
  scheduleRemindersHook('calendar')
  startHeldBackWeeklies()
  return true
}

/**
 * Resolve an offline merge conflict detected during LAN or Remote Host sync.
 * @param {string} planId
 * @param {'keep-mine' | 'keep-theirs' | 'dismiss'} choice
 * @param {{ now?: number }} [opts]
 */
export function resolveCalendarConflict (planId, choice = 'dismiss', { now = Date.now() } = {}) {
  const curList = calendarConflicts.value || []
  const conflict = curList.find((c) => c.planId === planId)
  calendarConflicts.set(curList.filter((c) => c.planId !== planId))
  if (!conflict || choice === 'dismiss') return { ok: Boolean(conflict) }
  const stillOpen = () => { calendarConflicts.set(curList); return NOT_SAVED }
  const wanted = choice === 'keep-mine' ? conflict.local : conflict.remote
  const curPlan = state.plans[planId] || null
  const bump = Math.max(
    now,
    (Number(curPlan?.updatedAt) || 0) + 1,
    (Number(conflict.local?.updatedAt) || 0) + 1,
    (Number(conflict.remote?.updatedAt) || 0) + 1,
    (Number(state.deleted?.[planId]) || 0) + 1
  )
  if (!wanted) {
    const ts = curPlan ? Math.max(deleteTimestamp(curPlan, now), bump) : bump
    const next = { ...state, plans: { ...state.plans }, deleted: { ...state.deleted, [planId]: ts } }
    delete next.plans[planId]
    if (!commit(next)) return stillOpen()
    return { ok: true, choice }
  }
  const prevDel = Number(state.deleted?.[planId]) || 0
  const pickNewerReg = (field, tsField) => {
    const aHas = curPlan && curPlan[field] !== undefined
    const bHas = wanted[field] !== undefined
    if (!aHas && !bHas) return null
    const aTs = aHas ? (Number(curPlan[tsField]) || 0) : -1
    const bTs = bHas ? (Number(wanted[tsField]) || 0) : -1
    const win = aTs > bTs ? { val: curPlan[field], ts: aTs } : { val: wanted[field], ts: bTs }
    return { val: win.val, ts: prevDel > 0 ? Math.max(win.ts, bump) : win.ts }
  }
  const mergedExceptions = {}
  const exKeys = new Set([...Object.keys(curPlan?.exceptions || {}), ...Object.keys(wanted.exceptions || {})])
  for (const k of exKeys) {
    const aEx = curPlan?.exceptions?.[k]
    const bEx = wanted.exceptions?.[k]
    const aTs = aEx ? (Number(aEx.updatedAt) || 0) : -1
    const bTs = bEx ? (Number(bEx.updatedAt) || 0) : -1
    const win = aTs > bTs ? aEx : bEx
    if (!win) continue
    mergedExceptions[k] = prevDel > 0
      ? { ...win, updatedAt: Math.max(Number(win.updatedAt) || 0, bump) }
      : { ...win }
  }
  const groupReg = pickNewerReg('group', 'groupUpdatedAt')
  const sharedReg = pickNewerReg('shared', 'sharedUpdatedAt')
  const nextEpReg = wanted.progressMode === 'plan' ? pickNewerReg('nextEpisode', 'nextEpisodeUpdatedAt') : null
  const revived = {
    ...wanted,
    createdAt: Math.max(Number(curPlan?.createdAt) || 0, Number(wanted.createdAt) || 0) || wanted.createdAt,
    ...(groupReg ? { group: groupReg.val, groupUpdatedAt: groupReg.ts } : {}),
    ...(sharedReg ? { shared: sharedReg.val, sharedUpdatedAt: sharedReg.ts } : {}),
    ...(nextEpReg ? { nextEpisode: nextEpReg.val, nextEpisodeUpdatedAt: nextEpReg.ts } : {}),
    exceptions: mergedExceptions,
    updatedAt: bump
  }
  const next = withPlan(revived)
  delete next.deleted[planId]
  if (!commit(next)) return stillOpen()
  seedWatchersFor(state.plans[planId])
  return { ok: true, choice }
}

/** For tests: validate a schedule the way peers will. */
export { sanitizeWatchPlan }

calendarSyncBridge.bind({
  getSnapshot: getWatchCalendarSnapshot,
  applyRemote: applyRemoteWatchCalendar,
  markSynced: markWatchCalendarSynced,
  clearSeenRatios: clearSeenEpisodeRatiosForResets,
  onChange: onWatchCalendarChange
})

// ---------------------------------------------------------------------------------------------------------------------
// Session reminders
// ---------------------------------------------------------------------------------------------------------------------

export const REMINDED_KEY = 'shiro-watch-calendar-reminded-v1'
const REMINDED_TTL_MS = 14 * DAY_MS
const DESKTOP_CHECK_MS = 30_000
const ANDROID_RESCHEDULE_DEBOUNCE_MS = 1_500

/**
 * The reminders due between now and `untilMs` (15 minutes before each timed session that has something to watch), for the
 * account signed in now. Episodes are named in full and the note's people are added ("Episode 5 at 20:00 · With Sarah").
 * @param {number} nowMs @param {number} untilMs
 */
export function upcomingReminderItems (nowMs, untilMs) {
  const owner = activeOwner()
  if (!owner) return []
  const { entries } = projectCalendarRange({
    plans: shownPlans(allPlans()),
    fromKey: localDateKey(nowMs - DAY_MS),
    toKey: localDateKey(untilMs),
    nowMs,
    activeOwner: owner,
    mediaOf: (plan) => resolveCalendarMedia(plan),
    cursorOf: (plan, media) => cursorInfoFor(plan, media),
    zeroOffsetOf: getZeroOffsetForMedia
  })
  return buildReminderItems({
    entries,
    nowMs,
    untilMs,
    peopleOf: (e) => {
      try { return peopleOfNote(liveNoteOf(e.media)) } catch { return [] }
    }
  })
}

/** Open a reminded show's page (loaded only when pressed). */
function openRemindedShow (mediaId, media) {
  import('@/modules/seasonal/hooks.js')
    .then(({ openAnimeDetails }) => openAnimeDetails(mediaCache?.value?.[mediaId] || media))
    .catch(() => {})
}

/** One reminder on a PC: a pop-up in the app while it is in front, else the system's notification. */
function fireDesktopReminder (item) {
  const plan = state.plans[item.planId]
  const media = mediaCache?.value?.[item.mediaId] || (plan ? resolveCalendarMedia(plan) : null)
  const focused = typeof document !== 'undefined' && typeof document.hasFocus === 'function' && document.hasFocus()
  const systemOn = settings?.value?.systemNotify !== false
  if (!focused && systemOn && typeof bridge.COMMON?.notify === 'function') {
    const link = `shiro://anime/${item.mediaId}`
    try {
      bridge.COMMON.notify({
        id: item.mediaId,
        title: item.title,
        message: item.body,
        icon: media?.coverImage?.medium || media?.coverImage?.extraLarge || undefined,
        heroImg: media?.bannerImage || undefined,
        button: [{ text: 'View Anime', activation: link }],
        activation: { type: 'protocol', launch: link }
      })
      return
    } catch (err) {
      console.warn('[watchCalendar] reminder notification failed', err?.message || err)
    }
  }
  try {
    toast.info(item.title, {
      description: item.body,
      duration: 15_000,
      action: { label: 'Open', onClick: () => openRemindedShow(item.mediaId, media) }
    })
  } catch {}
}

/**
 * A PC's reminder check (every 30 seconds while Shiro runs): each reminder whose time came and whose session has not been
 * on for more than 5 minutes is shown once, remembered for 14 days.
 * @param {number} [nowMs]
 * @returns {number} how many were shown
 */
export function checkDesktopReminders (nowMs = Date.now()) {
  let items
  try {
    items = upcomingReminderItems(nowMs, nowMs + 2 * DAY_MS)
  } catch (err) {
    console.warn('[watchCalendar] reminder check failed', err?.message || err)
    return 0
  }
  const reminded = readJson(REMINDED_KEY, {})
  let changed = false
  for (const [id, at] of Object.entries(reminded)) {
    if (!(Number(at) > nowMs - REMINDED_TTL_MS)) {
      delete reminded[id]
      changed = true
    }
  }
  let shown = 0
  for (const item of items) {
    if (!(item.fireAtMs <= nowMs && item.slotMs + REMINDER_LATE_MS >= nowMs)) continue
    if (reminded[item.id]) continue
    reminded[item.id] = nowMs
    changed = true
    shown++
    fireDesktopReminder(item)
  }
  if (changed) writeJson(REMINDED_KEY, reminded)
  return shown
}

let androidRescheduleTimer = null

/**
 * A phone hands the next 7 days of reminders to Android, which shows them with Shiro closed. Every change that moves one
 * asks again (debounced); with system notifications off, the ones handed over before are taken back.
 */
export function rescheduleAndroidReminders () {
  if (androidRescheduleTimer) clearTimeout(androidRescheduleTimer)
  androidRescheduleTimer = setTimeout(() => {
    androidRescheduleTimer = null
    runAndroidReminders().catch(() => {})
  }, ANDROID_RESCHEDULE_DEBOUNCE_MS)
  androidRescheduleTimer.unref?.()
}

async function runAndroidReminders () {
  const schedule = bridge.ANDROID?.scheduleCalendarReminders
  if (typeof schedule !== 'function') return
  const nowMs = Date.now()
  let items = []
  if (settings?.value?.systemNotify !== false) {
    try {
      items = upcomingReminderItems(nowMs, nowMs + 7 * DAY_MS)
    } catch (err) {
      console.warn('[watchCalendar] reminder schedule failed', err?.message || err)
      return
    }
  }
  const due = items.filter((i) => i.fireAtMs > Date.now()).map((i) => ({
    planId: i.planId,
    exKey: i.exKey,
    mediaId: i.mediaId,
    fireAtMs: i.fireAtMs,
    title: i.title,
    body: i.body
  }))
  await schedule(due)
}

let remindersStarted = false

/** Start the reminders this device can show: a PC checks every 30 seconds; a phone hands them to Android; a TV has none. */
function startReminders () {
  if (remindersStarted || SUPPORTS.isTV) return
  remindersStarted = true
  // Both PC and Android Phone check every 30s for foreground in-app toasts (and fallback when systemNotify is off).
  const timer = setInterval(() => {
    if (SUPPORTS.isAndroid) {
      const focused = typeof document !== 'undefined' && typeof document.hasFocus === 'function' && document.hasFocus()
      const systemOn = settings?.value?.systemNotify !== false
      if (!focused && systemOn) return
    }
    checkDesktopReminders()
  }, DESKTOP_CHECK_MS)
  timer.unref?.()
  if (!SUPPORTS.isAndroid) return
  onReminderDepsChanged(() => rescheduleAndroidReminders())
  const choice = (value) => `${value?.systemNotify !== false}:${value?.adult}`
  let chosen = choice(settings?.value)
  settings?.subscribe?.((value) => {
    if (choice(value) === chosen) return
    chosen = choice(value)
    rescheduleAndroidReminders()
  })
  try {
    bridge.ANDROID?.onAppStateChange?.((active) => { if (active) rescheduleAndroidReminders() })
  } catch {}
  rescheduleAndroidReminders()
}

// ---------------------------------------------------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Start listening: list loads, list changes and show data for scheduled shows redraw the calendar, missing show data is
 * fetched, the playback watcher (`'plan'` schedules) and the forward-only list watcher (`'list'` schedules) mark
 * sessions, and notes keep each schedule's "watched together" flag. Safe to call more than once.
 */
export function initWatchCalendar () {
  if (initialized) return
  initialized = true
  publish()
  startHeldBackWeeklies()

  // AniList lists loaded? (the newest answer wins; an older one finishing late is ignored)
  let listSeq = 0
  anilistClient.userLists?.subscribe?.((value) => {
    const seq = ++listSeq
    if (!Helper.isAniAuth()) {
      if (aniListsReady.value) aniListsReady.set(false)
      return
    }
    Promise.resolve(value).then((res) => {
      if (seq !== listSeq) return
      const ready = Boolean(Helper.hasUserListData(res))
      if (aniListsReady.value !== ready) {
        aniListsReady.set(ready)
        bumpWatchCalendarVersion()
      }
    }).catch(() => {
      if (seq === listSeq && aniListsReady.value) aniListsReady.set(false)
    })
  })

  // MyAnimeList lists loaded/updated (observe MAL progress changes directly without waiting for mediaCache hydration)
  let malListSeq = 0
  malClient.userLists?.subscribe?.((value) => {
    const seq = ++malListSeq
    if (!Helper.isMalAuth()) {
      if (malListsReady.value) malListsReady.set(false)
      return
    }
    Promise.resolve(value).then((res) => {
      if (seq !== malListSeq) return
      const ready = Boolean(Helper.hasUserListData(res))
      let changed = false
      if (malListsReady.value !== ready) {
        malListsReady.set(ready)
        changed = true
      }
      const list = res?.data?.MediaList
      if (Array.isArray(list) && list.length && allPlans().length) {
        const owner = activeOwner()
        const byMalId = new Map()
        for (const row of list) {
          const idMal = Number(row?.node?.id)
          const statusObj = row?.node?.my_list_status || row?.list_status
          if (idMal > 0 && statusObj) byMalId.set(idMal, statusObj)
        }
        for (const plan of allPlans()) {
          if (plan.progressMode !== 'list' || plan.owner !== owner) continue
          const media = resolveCalendarMedia(plan)
          const idMal = Number(media?.idMal) || Number(plan?.meta?.idMal) || 0
          if (!idMal || !byMalId.has(idMal)) continue
          const norm = normalizeMalListStatus(byMalId.get(idMal))
          if (norm) {
            if (observeListProgress(plan, norm, { owner })) changed = true
            patchCachedListEntry(plan.mediaId, { ...(mediaCache?.value?.[plan.mediaId]?.mediaListEntry || {}), ...norm })
          }
        }
      }
      if (changed) {
        bumpWatchCalendarVersion()
        scheduleRemindersHook('list')
      }
    }).catch(() => {
      if (seq === malListSeq && malListsReady.value) malListsReady.set(false)
    })
  })

  // This device's list (signed out) changed: a list changed here may mark a session; one merged from a peer is only
  // remembered (that peer's calendar carries its marks).
  localList.onChange?.((e) => {
    if (!allPlans().length) return
    if (!Helper.isAuthorized()) {
      ensureLocalListInMediaCache(allPlans().map((p) => p.mediaId))
      const source = e?.source === 'remote' ? 'remote' : 'local'
      const owner = activeOwner()
      for (const plan of allPlans()) observeListProgress(plan, localList.get(plan.mediaId), { source, owner })
    }
    bumpWatchCalendarVersion()
    scheduleRemindersHook('list')
  })

  // A note changed: schedules follow whether their show is watched with people.
  notesVersion?.subscribe?.(() => {
    observeNotes()
    scheduleRemindersHook('notes')
  })

  Promise.resolve(cache?.isReady).catch(() => {}).then(() => {
    // Show data for a scheduled show changed: redraw, and (signed in) the list watcher reads its list entry.
    const seenMedia = new Map()
    mediaCache?.subscribe?.((value) => {
      let changed = false
      const signedIn = Helper.isAuthorized()
      const owner = activeOwner()
      for (const plan of allPlans()) {
        const media = value?.[plan.mediaId]
        if (seenMedia.get(plan.id) === media) continue
        seenMedia.set(plan.id, media)
        changed = true
        if (signedIn && media) observeListProgress(plan, media.mediaListEntry, { owner })
      }
      if (changed) {
        observeNotes()
        bumpWatchCalendarVersion()
        scheduleRemindersHook('media')
      }
    })
    // Signed out, the list is this device's: its first look (or what changed while the app was closed).
    if (!Helper.isAuthorized()) {
      const owner = activeOwner()
      for (const plan of allPlans()) observeListProgress(plan, localList.get(plan.mediaId), { owner })
    }

    // Playback: what was watched before now never counts as a new watch; then every save and merge is checked.
    for (const plan of allPlans()) if (plan.progressMode === 'plan') seedSeenEpisodeRatios(plan.mediaId)
    onAnimeProgressSaved((record) => { enqueuePlayback(() => handleProgressSaved(record)) })
    onAnimeProgressMerged(() => { enqueuePlayback(() => handleProgressMerged()) })
    onAnimeProgressReset(({ mediaId } = {}) => { clearSeenEpisodeRatiosForResets([mediaId]) })

    hydrateScheduledMedia().catch(() => {})
    for (const plan of allPlans()) {
      const media = mediaCache?.value?.[plan.mediaId]
      if (media) ensureZeroOffsetForMedia(media).catch(() => {})
    }
  })

  startReminders()
}
