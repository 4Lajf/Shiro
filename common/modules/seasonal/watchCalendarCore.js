/**
 * My calendar: the pure core (no DOM, no stores, no network). Everything the Schedule's "My calendar" view, its reminders,
 * its copy-week text and its watchers decide is decided here, so it runs unchanged in plain Node
 * (`watchCalendar.selftest.mjs`).
 *
 * Imports only relative, import-free helpers: `./grab/airing.js`, `../animeNotesCore.js`, `../humanDate.js`.
 *
 * Terms:
 * - A schedule (`WatchPlan`) belongs to one show and one owning account (`ani:<id>`, `mal:<id>` or `local`).
 * - A slot is one session of a schedule on one local day: a weekly occurrence, the one-time date, or an `add:YYYY-MM-DD`
 *   extra session. Exceptions (`plan.exceptions[key]`) skip, move, add, partly or fully mark a slot.
 * - Episodes are list episodes (1..N) everywhere; `zeroOffset` (1 for shows with an Episode 0) only shifts what is shown.
 * - Every date is a LOCAL calendar date ('YYYY-MM-DD'); day steps are built with `new Date(y, m, d + n)`, never `+ 24h`,
 *   so daylight-saving changes never move a session to the wrong day.
 */
import { episodeAiredAt, latestAiredEpisode } from './grab/airing.js'
import { parseAnimeNote, matchesNoteFilter } from '../animeNotesCore.js'
import { humanDayRange, humanMonthDay, humanTime, humanWeekday } from '../humanDate.js'

export const MINUTE_MS = 60_000
export const DAY_MS = 86_400_000
export const WEEK_MS = 7 * DAY_MS
export const REMINDER_LEAD_MS = 15 * MINUTE_MS
export const REMINDER_LATE_MS = 5 * MINUTE_MS
export const GROUP_EARLY_MS = 30 * MINUTE_MS
export const GROUP_LATE_MS = 45 * MINUTE_MS
export const MAX_EPISODES_PER_SESSION = 12

const DATE_KEY_RX = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_RX = /^([01]\d|2[0-3]):([0-5]\d)$/

// ---------------------------------------------------------------------------------------------------------------------
// Local, DST-safe date math
// ---------------------------------------------------------------------------------------------------------------------

const pad2 = (n) => String(n).padStart(2, '0')
const asDate = (v) => (v instanceof Date ? v : new Date(Number(v)))

/** 'YYYY-MM-DD' of a local day. @param {Date | number} date @returns {string} '' for an invalid date */
export function localDateKey (date) {
  const d = asDate(date)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/** Local midnight of a 'YYYY-MM-DD' key, or null when the key is not a real date. @param {unknown} key @returns {Date | null} */
export function parseLocalDateKey (key) {
  const m = DATE_KEY_RX.exec(String(key ?? ''))
  if (!m) return null
  const y = Number(m[1])
  const mo = Number(m[2]) - 1
  const d = Number(m[3])
  const date = new Date(y, mo, d, 0, 0, 0, 0)
  if (date.getFullYear() !== y || date.getMonth() !== mo || date.getDate() !== d) return null
  return date
}

/** Whether a string is a real local date key. @param {unknown} key */
export function isDateKey (key) {
  return parseLocalDateKey(key) != null
}

/** Whether a string is an 'HH:MM' 24-hour time. @param {unknown} hhmm */
export function isTimeString (hhmm) {
  return typeof hhmm === 'string' && TIME_RX.test(hhmm)
}

/** Local midnight `n` calendar days after `date`. @param {Date | number} date @param {number} n @returns {Date} */
export function addLocalDays (date, n) {
  const d = asDate(date)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + Number(n || 0), 0, 0, 0, 0)
}

/** `addLocalDays` on keys. @param {string} key @param {number} n @returns {string} */
export function addDaysToKey (key, n) {
  const d = parseLocalDateKey(key)
  return d ? localDateKey(addLocalDays(d, n)) : ''
}

/**
 * Local ms of a day and a clock time. `hhmm` null or missing: the day's local midnight.
 * @param {string} dateKey @param {string | null} [hhmm] @returns {number | null}
 */
export function localDateTimeMs (dateKey, hhmm = null) {
  const d = parseLocalDateKey(dateKey)
  if (!d) return null
  if (hhmm == null) return d.getTime()
  const m = TIME_RX.exec(String(hhmm))
  if (!m) return null
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), Number(m[1]), Number(m[2]), 0, 0).getTime()
}

/** ISO weekday, 1 = Monday .. 7 = Sunday. @param {Date | number} date */
export function isoWeekday (date) {
  const day = asDate(date).getDay()
  return day === 0 ? 7 : day
}

/** Local Monday midnight of the week holding `date`. @param {Date | number} date @returns {Date} */
export function startOfLocalWeek (date) {
  return addLocalDays(date, 1 - isoWeekday(date))
}

/**
 * The local week holding `date`: Monday midnight to the next Monday midnight (exclusive), and its first and last day keys.
 * @param {Date | number} date
 */
export function localWeekBounds (date) {
  const start = startOfLocalWeek(date)
  const next = addLocalDays(start, 7)
  return {
    start,
    startMs: start.getTime(),
    endMs: next.getTime(),
    startKey: localDateKey(start),
    endKey: localDateKey(addLocalDays(start, 6))
  }
}

/** Whole local calendar days from key `a` to key `b`. @param {string} a @param {string} b */
function daysBetweenKeys (a, b) {
  const da = parseLocalDateKey(a)
  const db = parseLocalDateKey(b)
  if (!da || !db) return 0
  const ua = Date.UTC(da.getFullYear(), da.getMonth(), da.getDate())
  const ub = Date.UTC(db.getFullYear(), db.getMonth(), db.getDate())
  return Math.round((ub - ua) / DAY_MS)
}

const dateOfKey = (key) => (String(key).startsWith('add:') ? String(key).slice(4) : String(key))

// ---------------------------------------------------------------------------------------------------------------------
// Timestamps (LAN last-write-wins)
// ---------------------------------------------------------------------------------------------------------------------

/** The timestamp for a core edit, a mode switch or a rebind: never behind the plan's own stamps, even on a lagging clock. */
export function nextPlanTimestamp (plan, now = Date.now()) {
  return Math.max(Number(now) || 0, (Number(plan?.updatedAt) || 0) + 1, (Number(plan?.createdAt) || 0) + 1)
}

/** The timestamp for an independent register (an exception, `nextEpisodeUpdatedAt`, `groupUpdatedAt`). */
export function nextFieldTimestamp (plan, prevFieldTs = 0, now = Date.now()) {
  return Math.max(Number(now) || 0, (Number(plan?.createdAt) || 0) + 1, (Number(prevFieldTs) || 0) + 1)
}

/** The tombstone for a removed schedule: newer than every stamp the plan carries. */
export function deleteTimestamp (plan, now = Date.now()) {
  let maxEx = 0
  for (const ex of Object.values(plan?.exceptions || {})) maxEx = Math.max(maxEx, Number(ex?.updatedAt) || 0)
  return Math.max(
    Number(now) || 0,
    (Number(plan?.updatedAt) || 0) + 1,
    (Number(plan?.nextEpisodeUpdatedAt) || 0) + 1,
    (Number(plan?.groupUpdatedAt) || 0) + 1,
    (Number(plan?.sharedUpdatedAt) || 0) + 1,
    maxEx + 1
  )
}

/**
 * The owner-only `group` register: only the owning account writes it, and only when it really changes.
 * @returns {{ group: boolean, groupUpdatedAt: number } | null}
 */
export function ownerGroupPatch (plan, activeOwner, nextGroup, now = Date.now()) {
  if (!plan || !activeOwner || plan.owner !== activeOwner) return null
  const want = Boolean(nextGroup)
  if (want === Boolean(plan.group)) return null
  return { group: want, groupUpdatedAt: nextFieldTimestamp(plan, plan.groupUpdatedAt, now) }
}

/**
 * The owner-only `shared` register: lets a group schedule appear across accounts on this device and LAN.
 * @returns {{ shared: boolean, sharedUpdatedAt: number } | null}
 */
export function ownerSharedPatch (plan, activeOwner, nextShared, now = Date.now()) {
  if (!plan || !activeOwner || plan.owner !== activeOwner) return null
  const want = Boolean(nextShared)
  if (want === Boolean(plan.shared)) return null
  return { shared: want, sharedUpdatedAt: nextFieldTimestamp(plan, plan.sharedUpdatedAt, now) }
}

// ---------------------------------------------------------------------------------------------------------------------
// Accounts & visibility
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Whether a schedule shows on this device for the account signed in now (`'local'` when signed out, null while the
 * account is still loading). Another named account's schedules stay hidden unless explicitly marked `shared`.
 */
export function isPlanVisibleOnDevice (plan, activeOwner) {
  if (!plan?.owner) return false
  if (plan.owner === 'local') return true
  if (plan.shared === true) return true
  if (!activeOwner) return false
  if (activeOwner === 'local') return true
  return plan.owner === activeOwner
}

/** Whether a schedule is shown as another account's (no episode numbers, no list marking). */
export function isOtherAccountPlan (plan, activeOwner) {
  return !plan?.owner || activeOwner !== plan.owner
}

/** The one schedule a show's menu acts on: own > signed-out `local` > newest `updatedAt`, then `id`. */
export function selectPrimaryVisiblePlan (plans, mediaId, activeOwner) {
  const id = Number(mediaId)
  const rank = (p) => (activeOwner && p.owner === activeOwner ? 0 : p.owner === 'local' ? 1 : 2)
  const list = (Array.isArray(plans) ? plans : Object.values(plans || {}))
    .filter((p) => p && Number(p.mediaId) === id && isPlanVisibleOnDevice(p, activeOwner))
  list.sort((a, b) => rank(a) - rank(b) || (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0) || (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0))
  return list[0] || null
}

/** Whether a signed-out schedule may move to the signed-in account (never onto a show that account already schedules). */
export function canRebindLocalPlan (plan, plans, activeOwner) {
  if (!plan || plan.owner !== 'local' || !activeOwner || activeOwner === 'local') return false
  const list = Array.isArray(plans) ? plans : Object.values(plans || {})
  return !list.some((p) => p && p.id !== plan.id && Number(p.mediaId) === Number(plan.mediaId) && p.owner === activeOwner)
}

// ---------------------------------------------------------------------------------------------------------------------
// List entries
// ---------------------------------------------------------------------------------------------------------------------

/** A media object carrying the signed-out list's entry in AniList's shape (or none). */
export function attachLocalListEntry (media, localEntry) {
  if (!media || typeof media !== 'object') return media
  if (!localEntry) return { ...media, mediaListEntry: null }
  return {
    ...media,
    mediaListEntry: {
      ...localEntry,
      customLists: (localEntry.customLists || []).map((name) => (typeof name === 'string' ? { name, enabled: true } : name))
    }
  }
}

const MAL_STATUS_TO_LIST = { watching: 'CURRENT', completed: 'COMPLETED', on_hold: 'PAUSED', dropped: 'DROPPED', plan_to_watch: 'PLANNING' }

function parseMalFuzzyDate (raw) {
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(String(raw || '').trim())
  if (!m) return undefined
  return {
    year: Number(m[1]),
    ...(m[2] ? { month: Number(m[2]) } : {}),
    ...(m[3] ? { day: Number(m[3]) } : {})
  }
}

/**
 * MyAnimeList's `my_list_status` as an AniList-shaped list entry, or null when the show is not on the list.
 * @param {any} raw
 */
export function normalizeMalListStatus (raw) {
  if (!raw || typeof raw !== 'object') return null
  const base = MAL_STATUS_TO_LIST[String(raw.status || '')]
  if (!base) return null
  const status = base === 'CURRENT' && raw.is_rewatching ? 'REPEATING' : (base === 'COMPLETED' && raw.is_rewatching ? 'REPEATING' : base)
  const progress = Math.max(0, Math.floor(Number(raw.num_episodes_watched) || 0))
  const score = Math.max(0, Math.min(10, Number(raw.score) || 0))
  const repeat = Math.max(0, Math.floor(Number(raw.num_times_rewatched) || 0))
  const updatedMs = Date.parse(raw.updated_at || '')
  const startedAt = parseMalFuzzyDate(raw.start_date)
  const completedAt = parseMalFuzzyDate(raw.finish_date)
  return {
    status,
    progress,
    score,
    repeat,
    ...(typeof raw.comments === 'string' ? { notes: raw.comments } : {}),
    ...(startedAt ? { startedAt } : {}),
    ...(completedAt ? { completedAt } : {}),
    ...(Number.isFinite(updatedMs) ? { updatedAt: Math.floor(updatedMs / 1000) } : {})
  }
}

/**
 * The status and the fields a "Mark session watched" writes (mirrors the playback rule of helper.js): planning, paused or
 * dropped become watching, a rewatch stays a rewatch until its finale, the finale completes (and counts the rewatch).
 * The AniList score is passed through raw (`87` stays `87`); lists and notes are never sent.
 */
export function buildListStatusPayload ({ prevStatus, prevRepeat = 0, epEnd, maxEp = 0, mediaStatus, isAniAuth = false, scoreRaw = null } = {}) {
  const finale = Number(maxEp) > 0 && Number(epEnd) >= Number(maxEp) && mediaStatus !== 'NOT_YET_RELEASED'
  const status = finale ? 'COMPLETED' : (prevStatus === 'REPEATING' ? 'REPEATING' : 'CURRENT')
  const payload = { episode: Number(epEnd) }
  if (finale && prevStatus === 'REPEATING') payload.repeat = (Number(prevRepeat) || 0) + 1
  if (isAniAuth && scoreRaw != null && scoreRaw !== '' && Number.isFinite(Number(scoreRaw))) payload.score = Number(scoreRaw)
  return { status, payload }
}

// ---------------------------------------------------------------------------------------------------------------------
// Airing
// ---------------------------------------------------------------------------------------------------------------------

/** When AniList's next episode airs, in ms, read defensively. */
function nextAiringMsOf (media) {
  const next = media?.nextAiringEpisode
  if (!next || next.episode == null) return null
  const at = Number(next.airingAt)
  if (Number.isFinite(at) && at > 0) return at * 1000
  const fromNodes = episodeAiredAt(media, next.episode)
  if (fromNodes != null) return fromNodes
  const cachedAt = Number(media?.cachedAt)
  const left = Number(next.timeUntilAiring)
  if (cachedAt > 0 && Number.isFinite(left)) return cachedAt + left * 1000
  return null
}

/**
 * When one list episode airs (or aired), in local ms, or null when unknown. Episodes after the next one are estimated a
 * week apart (Japanese broadcast time has no daylight saving). The episode just before the next one is estimated only
 * when that estimate is already past: on a two-week break it returns null, so the episode counts as aired.
 * @param {any} media @param {number} ep @param {number} [nowMs]
 */
export function episodeAirsAtMs (media, ep, nowMs = Date.now()) {
  const want = Number(ep)
  if (!media || !Number.isFinite(want)) return null
  const exact = episodeAiredAt(media, want)
  if (exact != null) return exact
  const next = media.nextAiringEpisode
  if (!next || next.episode == null) return null
  const nextEp = Number(next.episode)
  const nextMs = nextAiringMsOf(media)
  if (nextMs == null) return null
  if (want === nextEp) return nextMs
  if (want > nextEp || want === nextEp - 1) {
    const estimated = nextMs + (want - nextEp) * WEEK_MS
    if (want === nextEp - 1) return estimated <= nowMs ? estimated : null
    return estimated
  }
  return null
}

/**
 * Whether a list episode is out by `atMs` (evaluated with what is known at `nowMs`).
 * @param {any} media @param {number} ep @param {number} atMs @param {number} [nowMs]
 */
export function isEpisodeAiredBy (media, ep, atMs, nowMs = atMs) {
  const want = Number(ep)
  if (!Number.isFinite(want) || want < 1) return false
  if (!media) return false
  const status = media.status
  if (status === 'CANCELLED') return want <= (latestAiredEpisode(media, atMs) || Number(media.episodes) || 0)
  if (status === 'HIATUS') return want <= latestAiredEpisode(media, atMs)
  if (status === 'FINISHED' && Number(media.episodes) > 0) return want <= Number(media.episodes)
  const airsAt = episodeAirsAtMs(media, want, nowMs)
  if (airsAt != null) return airsAt <= atMs
  const next = media.nextAiringEpisode
  if (next?.episode != null && want < Number(next.episode)) return true
  if (status === 'NOT_YET_RELEASED') return false
  if (status === 'RELEASING' && !Number(media.cachedAt)) return false
  return Number(media.episodes) > 0 ? want <= Number(media.episodes) : true
}

/** Consecutive aired episodes from `start`, at most `span`, never past `totalEps`. */
function readyCountFrom (media, start, span, totalEps, atMs, nowMs) {
  if (start == null || span <= 0) return 0
  const last = Math.min(totalEps || Infinity, start + span - 1)
  let count = 0
  for (let ep = start; ep <= last; ep++) {
    if (!isEpisodeAiredBy(media, ep, atMs, nowMs)) break
    count++
  }
  return count
}

/** The show's episode total, from the media or the schedule's stored metadata. */
export function totalEpisodesOf (media, plan) {
  const n = Number(media?.episodes) || Number(plan?.meta?.episodes) || 0
  return n > 0 ? n : null
}

/** Whether a show is a single sitting (a movie, or one episode in all). */
export function isSingleSitting (media, plan) {
  const format = media?.format || plan?.meta?.format
  return format === 'MOVIE' || totalEpisodesOf(media, plan) === 1
}

// ---------------------------------------------------------------------------------------------------------------------
// Cursor
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Where a schedule's next episode is read from.
 * - `'plan'` mode: the schedule's own `nextEpisode`.
 * - `'list'` mode, another account's schedule: no episode (`isOtherAccount`).
 * - `'list'` mode, own: the live list progress + 1, else the last progress seen + 1, else 1 when the list is this device's
 *   (or a MyAnimeList show the site cannot know), else "Not on list" once the lists loaded, else "Loading…".
 */
export function resolvePlanCursor ({ plan, activeOwner, liveProgress = null, lastSeen = null, signedOut = false, isMal = false, isAniAuth = false, aniListsReady = false, media = null } = {}) {
  const none = { cursor: null, isOtherAccount: false, isLoadingList: false, isNotOnList: false }
  if (!plan) return none
  if (plan.progressMode === 'plan') return { ...none, cursor: Math.max(1, Number(plan.nextEpisode) || 1) }
  if (isOtherAccountPlan(plan, activeOwner)) return { ...none, isOtherAccount: true }
  if (liveProgress != null && Number.isFinite(Number(liveProgress))) return { ...none, cursor: Math.max(0, Number(liveProgress)) + 1 }
  if (lastSeen != null && Number.isFinite(Number(lastSeen))) return { ...none, cursor: Math.max(0, Number(lastSeen)) + 1 }
  const hydrated = Number(media?.cachedAt) > 0
  if (signedOut || (isMal && hydrated && !Number(media?.idMal))) return { ...none, cursor: 1 }
  const listsLoaded = isAniAuth ? Boolean(aniListsReady) : (isMal && hydrated && media?.mediaListEntry === null)
  if (listsLoaded) return { ...none, isNotOnList: true }
  return { ...none, isLoadingList: true }
}

// ---------------------------------------------------------------------------------------------------------------------
// Slots
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Every slot of a schedule whose original or effective day falls in [fromKey, toKey], oldest first. Skipped and cleared
 * slots are returned too (`action`), so callers can tell what was settled.
 * @param {any} plan @param {string} fromKey @param {string} toKey
 */
export function listPlanSlots (plan, fromKey, toKey) {
  if (!plan || !isDateKey(fromKey) || !isDateKey(toKey) || fromKey > toKey) return []
  const exceptions = plan.exceptions || {}
  const seen = new Set()
  const out = []
  const push = (key) => {
    if (seen.has(key)) return
    seen.add(key)
    const slot = buildSlot(plan, key, exceptions[key])
    if (!slot) return
    const inRange = (k) => k >= fromKey && k <= toKey
    if (inRange(slot.dateKey) || inRange(slot.origDateKey)) out.push(slot)
  }
  if (plan.kind === 'once') {
    if (isDateKey(plan.date)) push(plan.date)
  } else {
    const days = new Set((plan.weekdays || []).map(Number))
    const startKey = isDateKey(plan.startDate) && plan.startDate > fromKey ? plan.startDate : fromKey
    const span = daysBetweenKeys(startKey, toKey)
    const first = parseLocalDateKey(startKey)
    for (let i = 0; first && i <= span; i++) {
      const d = addLocalDays(first, i)
      if (days.has(isoWeekday(d))) push(localDateKey(d))
    }
  }
  for (const key of Object.keys(exceptions)) push(key)
  out.sort((a, b) => a.sortMs - b.sortMs || a.exKey.localeCompare(b.exKey))
  return out
}

/** One slot from its key and exception; null for a cleared extra session or an invalid key. */
function buildSlot (plan, key, ex) {
  const isExtra = key.startsWith('add:')
  const origDateKey = dateOfKey(key)
  if (!isDateKey(origDateKey)) return null
  if (!isExtra && (!ex || ex.action === 'cleared')) {
    // A plain (or cleared) occurrence: must belong to the schedule.
    if (plan.kind === 'once' ? origDateKey !== plan.date : (origDateKey < (plan.startDate || '') || !(plan.weekdays || []).map(Number).includes(isoWeekday(parseLocalDateKey(origDateKey))))) return null
  }
  let action = ex?.action || (isExtra ? 'cleared' : 'open')
  if (action === 'cleared') {
    if (isExtra) return null
    action = 'open'
  }
  if (isExtra && action === 'add') action = 'open'
  const moved = action === 'move' || ((action === 'partial' || action === 'done') && isDateKey(ex?.toDate))
  const dateKey = moved && isDateKey(ex?.toDate) ? ex.toDate : origDateKey
  const time = ex && ex.toTime !== undefined && (action !== 'open' || isExtra) ? (isTimeString(ex.toTime) ? ex.toTime : null) : (isTimeString(plan.time) ? plan.time : null)
  const slotMs = time ? localDateTimeMs(dateKey, time) : null
  const dayStartMs = localDateTimeMs(dateKey)
  const origTime = isTimeString(plan.time) ? plan.time : null
  const origSlotMs = isExtra ? (slotMs ?? dayStartMs) : (origTime ? localDateTimeMs(origDateKey, origTime) : localDateTimeMs(origDateKey))
  const perSession = plan.episodesPerSession === null ? null : clampSpan(plan.episodesPerSession)
  const span = isExtra && ex?.episodes !== undefined
    ? (ex.episodes === null ? null : clampSpan(ex.episodes))
    : perSession
  const anyEpisodes = span === null
  return {
    exKey: key,
    ex: ex || null,
    isExtra,
    action: action === 'move' ? 'open' : action,
    moved: action === 'move' || moved,
    origDateKey,
    origSlotMs,
    dateKey,
    time,
    slotMs,
    // Start of the slot as one instant: its time, else the day's start ("Anytime").
    anchorMs: slotMs ?? dayStartMs,
    // When readiness is judged: its time, else 23:59 of the day.
    evalMs: slotMs ?? localDateTimeMs(dateKey, '23:59'),
    sortMs: slotMs ?? dayStartMs,
    span,
    anyEpisodes,
    epStart: ex && Number(ex.epStart) > 0 ? Number(ex.epStart) : null,
    epEnd: ex && Number(ex.epEnd) > 0 ? Number(ex.epEnd) : null
  }
}

function clampSpan (n) {
  const v = Math.floor(Number(n) || 1)
  return Math.max(1, Math.min(MAX_EPISODES_PER_SESSION, v))
}

/**
 * Whether a schedule already has a session on a day (anything but skipped or cleared), leaving out the slot being moved.
 * @param {any} plan @param {string} dateKey @param {{ excludeKey?: string | null }} [o]
 */
export function isOccupiedDate (plan, dateKey, { excludeKey = null } = {}) {
  if (!plan || !isDateKey(dateKey)) return false
  return listPlanSlots(plan, dateKey, dateKey).some((s) => s.dateKey === dateKey && s.action !== 'skip' && s.exKey !== excludeKey)
}

/**
 * The latest settled instant of a schedule as seen at `refMs`: every 'done' slot, and every skipped or moved slot whose
 * original time has passed. Skipping a future day never hides a missed earlier one.
 */
export function lastResolvedMs (plan, refMs, excludeKey = null) {
  let last = 0
  for (const [key, ex] of Object.entries(plan?.exceptions || {})) {
    if (!ex) continue
    const slot = buildSlot(plan, key, ex)
    if (ex.action === 'done') {
      if (slot) last = Math.max(last, slot.anchorMs)
    } else if (ex.action === 'skip' || ex.action === 'move') {
      if (ex.action === 'move' && excludeKey != null && key === excludeKey) continue
      const orig = slot ? slot.origSlotMs : localDateTimeMs(dateOfKey(key))
      if (orig != null && orig <= refMs) last = Math.max(last, orig)
    }
  }
  return last
}

/**
 * The one session of a one-time schedule as it stands: its day and time with a move applied, and what became of it ('open', 'skip',
 * 'partial' or 'done'). Null for a weekly schedule.
 * @param {any} plan @returns {{ date: string, time: string | null, action: string } | null}
 */
export function oneTimeSession (plan) {
  if (plan?.kind !== 'once') return null
  const slot = buildSlot(plan, plan.date, plan.exceptions?.[plan.date])
  return slot && { date: slot.dateKey, time: slot.time, action: slot.action }
}

/**
 * What an edit of a schedule does to its sessions that were moved, skipped or added. The one rule, for every edit:
 * 1. An edit that leaves the days as they are leaves all of them as they are. Watched sessions are never touched.
 * 2. A one-time schedule's day and time are those of its one session (`oneTimeSession`), so saving it puts the session there: the
 *    move or skip it had is over. A partly watched one is moved there itself and keeps what was watched.
 * 3. New weekdays count from today (from tomorrow when today is a new day whose time has passed): no session is missed that was
 *    never planned. The one missed before on a day that stays is kept.
 * 4. A move or skip still ahead, of a day no longer scheduled, is over.
 * 5. One session a day: an added one gives way to the schedule's own, a moved one too (then its own day stays without one). On a day
 *    whose own session is skipped or moved away they stay. A partly watched one that was moved there is the day's own from then on.
 * It writes only what every version stores and merges: `date`, `time`, `startDate` and exceptions.
 * @param {any} prev the schedule before @param {any} next as edited, with the exceptions to go on from
 * @param {{ now: number, startDate?: string | null }} o `startDate`: a start that was asked for
 * @returns {any} `next` with its days settled
 */
export function settleEditedDays (prev, next, { now, startDate = null }) {
  const todayKey = localDateKey(now)
  const exceptions = { ...(next.exceptions || {}) }
  const stamp = (key, ex) => { exceptions[key] = { ...ex, updatedAt: nextFieldTimestamp(next, exceptions[key]?.updatedAt, now) } }
  const isExtraKey = (key) => key.startsWith('add:')
  const isOff = (ex) => ex?.action === 'skip' || ex?.action === 'move'
  const dropExtrasOn = (isTaken) => {
    for (const [key, ex] of Object.entries(exceptions)) {
      if (isExtraKey(key) && (ex.action === 'add' || ex.action === 'partial') && isTaken(dateOfKey(key))) stamp(key, { action: 'cleared' })
    }
  }

  if (next.kind === 'once') {
    const session = oneTimeSession({ ...prev, exceptions })
    const isSameDay = session != null && session.action !== 'skip' && session.date === next.date
    if (isSameDay && (session.time === next.time || session.action === 'done')) {
      return { ...next, date: prev.date, time: session.time === next.time ? prev.time : next.time, startDate: startDate || prev.startDate }
    }
    if (session?.action === 'partial') {
      stamp(prev.date, { ...exceptions[prev.date], toDate: next.date, toTime: next.time })
      dropExtrasOn((day) => day === next.date)
      return { ...next, date: prev.date, startDate: startDate || prev.startDate, exceptions }
    }
    for (const [key, ex] of Object.entries(exceptions)) {
      if (isExtraKey(key) || !isOff(ex)) continue
      if (prev.kind === 'once' || key === next.date || (ex.toDate || key) >= todayKey) stamp(key, { action: 'cleared' })
    }
    dropExtrasOn((day) => day === next.date)
    return { ...next, startDate: startDate || next.date, exceptions }
  }

  const dayOf = (key) => isoWeekday(parseLocalDateKey(key))
  const days = new Set(next.weekdays || [])
  const before = new Set(prev.kind === 'weekly' ? prev.weekdays : [])
  const isSame = days.size === before.size && [...days].every((d) => before.has(d))
  // A start still ahead on a weekly schedule is the "from tomorrow" of an earlier edit: today is a new day again.
  const startsLater = prev.kind === 'weekly' && prev.startDate > todayKey
  let start = prev.startDate
  if ([...days].some((d) => !before.has(d)) || startsLater) {
    const isTodayNew = days.has(dayOf(todayKey)) && (startsLater || !before.has(dayOf(todayKey)))
    start = isTodayNew && next.time && localDateTimeMs(todayKey, next.time) < now ? addDaysToKey(todayKey, 1) : todayKey
    // A one-time schedule's start that is not its day was set on purpose.
    if (prev.kind === 'once' && prev.startDate !== prev.date && prev.startDate > start) start = prev.startDate
  }
  if (startDate) start = startDate
  if (isSame) return { ...next, startDate: start }

  if (start > prev.startDate) {
    const older = { ...prev, exceptions }
    const resolvedMs = lastResolvedMs(older, now)
    const missed = listPlanSlots(older, localDateKey(addLocalDays(startOfLocalWeek(now), -7)), addDaysToKey(start, -1)).filter((s) =>
      !s.isExtra && !s.moved && (s.action === 'partial' || (s.action === 'open' && days.has(dayOf(s.exKey)) && s.evalMs >= (Number(prev.createdAt) || 0))) && s.anchorMs > resolvedMs)
    const last = missed[missed.length - 1]
    // Kept as a move to its own day, which a later start does not hide.
    if (last) stamp(last.exKey, last.action === 'partial' ? { ...last.ex, toDate: last.exKey } : { action: 'move', toDate: last.exKey })
  }
  for (const [key, ex] of Object.entries(exceptions)) {
    if (isExtraKey(key) || !isOff(ex) || key < todayKey) continue
    if (!days.has(dayOf(key)) || (prev.kind === 'once' && ex.action === 'skip')) stamp(key, { action: 'cleared' })
  }
  const hasOwn = (day) => day >= todayKey && day >= start && days.has(dayOf(day)) && !isOff(exceptions[day])
  for (const [key, ex] of Object.entries(exceptions)) {
    if (!isExtraKey(key) && ex.action === 'move' && ex.toDate && ex.toDate !== key && hasOwn(ex.toDate)) stamp(key, { action: 'skip' })
    if (!isExtraKey(key) && ex.action === 'partial' && ex.toDate && ex.toDate !== key && hasOwn(ex.toDate) && [undefined, 'cleared'].includes(exceptions[ex.toDate]?.action)) {
      const { toDate, toTime: _time, ...watched } = ex
      stamp(toDate, watched)
      stamp(key, { action: 'skip' })
    }
  }
  dropExtrasOn(hasOwn)
  return { ...next, startDate: start, exceptions }
}

/** Grace while a timed session is still "now": the length of its episodes. */
function graceMsOf (slot, media) {
  return (slot.span || 1) * (Number(media?.duration) || 24) * MINUTE_MS
}

/**
 * Walk one schedule's slots from the start of the previous week (or the schedule's start) up to `untilKey`, assigning
 * episodes. Missed slots and superseded past slots consume nothing; finished shows stop the walk.
 * @returns {{ slots: any[], cursorAfter: number | null, missedSlot: any | null, finished: boolean }}
 */
export function walkPlan (plan, { media = null, cursorInfo, nowMs, fromKey, untilKey }) {
  const info = cursorInfo || { cursor: null }
  const todayKey = localDateKey(nowMs)
  const totalEps = totalEpisodesOf(media, plan)
  const createdKey = localDateKey(Number(plan.createdAt) || 0)
  const walkFrom = (isDateKey(plan.startDate) && plan.startDate > fromKey) ? plan.startDate : fromKey
  const rangeFrom = fromKey < walkFrom ? fromKey : walkFrom
  const all = listPlanSlots(plan, rangeFrom, untilKey)
  const resolvedMs = lastResolvedMs(plan, nowMs)
  let cursor = info.cursor
  const out = []

  const finishedAt = (c) => totalEps != null && c != null && c > totalEps
  const classify = (slot) => {
    if (slot.slotMs != null) {
      if (nowMs >= slot.slotMs + graceMsOf(slot, media)) return 'past'
      if (slot.dateKey === todayKey || slot.slotMs <= nowMs) return 'active'
      return 'upcoming'
    }
    if (slot.dateKey < todayKey) return 'past'
    return slot.dateKey === todayKey ? 'active' : 'upcoming'
  }

  // 'done' slots: history, frozen.
  for (const slot of all) {
    if (slot.action !== 'done') continue
    out.push({ ...slot, phase: classify(slot), state: 'done', epStart: slot.epStart, epEnd: slot.epEnd, readyCount: 0, consumed: 0 })
  }

  // Past slots (0 consumed); the newest that still waits on an aired episode is Missed.
  const live = all.filter((s) => s.action === 'open' || s.action === 'partial')
  const pastCandidates = []
  for (const slot of live) {
    const minKey = (slot.isExtra || slot.moved || plan.kind === 'once') ? fromKey : walkFrom
    if (slot.dateKey < minKey) continue
    if (!slot.isExtra && !slot.ex && plan.kind !== 'once') {
      if (slot.slotMs != null ? slot.slotMs < (Number(plan.createdAt) || 0) : slot.dateKey < createdKey) continue
    }
    const phase = classify(slot)
    if (phase !== 'past') continue
    if (slot.action === 'partial' && cursor != null && slot.epEnd != null && cursor > slot.epEnd) {
      out.push({ ...slot, phase, state: 'completed', readyCount: 0, consumed: 0 })
      continue
    }
    const slotResolvedMs = slot.moved ? lastResolvedMs(plan, nowMs, slot.exKey) : resolvedMs
    const after = slot.anchorMs > slotResolvedMs
    if (cursor == null || !after || finishedAt(cursor)) {
      out.push({ ...slot, phase, state: 'superseded', epStart: null, epEnd: null, readyCount: 0, consumed: 0 })
      continue
    }
    const start = slot.action === 'partial' && slot.epStart != null ? Math.max(slot.epStart, cursor) : cursor
    if (!isEpisodeAiredBy(media, start, slot.evalMs, nowMs)) continue // unaired past slots are left out
    pastCandidates.push({ slot, phase, start })
  }
  let missedSlot = null
  pastCandidates.forEach(({ slot, phase, start }, i) => {
    const maxSpan = slot.action === 'partial' && slot.epEnd != null ? slot.epEnd - start + 1 : (slot.span || 1)
    const ready = readyCountFrom(media, start, maxSpan, totalEps, slot.evalMs, nowMs)
    const epEnd = start + Math.max(1, ready) - 1
    if (i === pastCandidates.length - 1) {
      missedSlot = {
        ...slot,
        phase,
        state: 'missed',
        epStart: start,
        epEnd,
        readyCount: ready,
        consumed: 0,
        episodeAirsAtMs: episodeAirsAtMs(media, start, nowMs)
      }
      out.push(missedSlot)
    } else {
      out.push({
        ...slot,
        phase,
        state: 'superseded',
        epStart: null,
        epEnd: null,
        readyCount: 0,
        consumed: 0,
        isPastMarkable: ready > 0,
        pastEpStart: start,
        pastEpEnd: epEnd,
        pastReadyCount: ready
      })
    }
  })

  // Active and upcoming slots, assigned in order.
  let finished = finishedAt(cursor)
  for (const slot of live) {
    const minKey = (slot.isExtra || slot.moved || plan.kind === 'once') ? fromKey : walkFrom
    if (slot.dateKey < minKey || slot.dateKey > untilKey) continue
    if (!slot.isExtra && !slot.ex && plan.kind !== 'once') {
      if (slot.slotMs != null ? slot.slotMs < (Number(plan.createdAt) || 0) : slot.dateKey < createdKey) continue
    }
    const phase = classify(slot)
    if (phase === 'past') continue
    if (finishedAt(cursor)) { finished = true; break }
    if (slot.action === 'partial' && cursor != null && slot.epEnd != null && cursor > slot.epEnd) {
      out.push({ ...slot, phase, state: 'completed', readyCount: 0, consumed: 0 })
      continue
    }
    if (cursor == null) {
      out.push({ ...slot, phase, state: phase, epStart: null, epEnd: null, readyCount: 0, consumed: 0, episodeAirsAtMs: null })
      continue
    }
    const start = slot.action === 'partial' && slot.epStart != null ? Math.max(slot.epStart, cursor) : cursor
    const maxSpan = slot.action === 'partial' && slot.epEnd != null ? slot.epEnd - start + 1 : (slot.span || 1)
    const ready = readyCountFrom(media, start, maxSpan, totalEps, slot.evalMs, nowMs)
    const entry = {
      ...slot,
      phase,
      state: phase,
      epStart: start,
      epEnd: ready > 0 ? start + ready - 1 : start,
      readyCount: ready,
      consumed: slot.anyEpisodes ? 0 : ready,
      episodeAirsAtMs: episodeAirsAtMs(media, start, nowMs)
    }
    out.push(entry)
    if (ready > 0 && !slot.anyEpisodes) cursor = Math.max(cursor, entry.epEnd + 1)
  }
  if (finishedAt(cursor)) finished = true

  // One markable slot: active now > newest Missed > first upcoming (active & upcoming require airedNow so pre-broadcast episodes are not markable early).
  const airedNowFor = (s) => s.epStart != null && isEpisodeAiredBy(media, s.epEnd ?? s.epStart, nowMs, nowMs)
  const markable =
    out.find((s) => s.state === 'active' && s.readyCount > 0 && airedNowFor(s)) ||
    (missedSlot && missedSlot.readyCount > 0 ? missedSlot : null) ||
    out.filter((s) => s.state === 'upcoming' && s.readyCount > 0 && airedNowFor(s)).sort((a, b) => a.sortMs - b.sortMs)[0] ||
    null
  for (const s of out) {
    s.isMarkable = s === markable
    if (!s.isMarkable && s.state === 'missed' && (Number(s.readyCount) || 0) > 0 && s.epStart != null) {
      s.isPastMarkable = true
      s.pastEpStart = s.epStart
      s.pastEpEnd = s.epEnd ?? s.epStart
      s.pastReadyCount = s.readyCount
    }
  }

  out.sort((a, b) => a.sortMs - b.sortMs || a.exKey.localeCompare(b.exKey))
  return { slots: out, cursorAfter: cursor, missedSlot, finished }
}

/**
 * Whether a schedule still counts as on the calendar: a one-time session whose day passed (with nothing moved or added
 * ahead, and no Missed slot left) or a finished show (no Missed slot left) has ended.
 */
export function isPlanActive (plan, { nowMs = Date.now(), cursor = null, totalEps = null, missedActive = false } = {}) {
  if (!plan) return false
  if (missedActive) return true
  if (totalEps != null && cursor != null && cursor > totalEps) return false
  if (plan.kind !== 'once') return true
  const todayKey = localDateKey(nowMs)
  const onceEx = plan.exceptions?.[plan.date]
  const onceDate = onceEx?.action === 'move' && isDateKey(onceEx.toDate) ? onceEx.toDate : plan.date
  if (onceDate >= todayKey && onceEx?.action !== 'skip' && onceEx?.action !== 'done') return true
  for (const [key, ex] of Object.entries(plan.exceptions || {})) {
    if (!ex || ex.action === 'skip' || ex.action === 'cleared' || ex.action === 'done') continue
    const date = ex.toDate && isDateKey(ex.toDate) ? ex.toDate : dateOfKey(key)
    if (date >= todayKey && (key.startsWith('add:') || ex.action === 'move' || ex.action === 'partial')) return true
  }
  return false
}

// ---------------------------------------------------------------------------------------------------------------------
// Projection
// ---------------------------------------------------------------------------------------------------------------------

const titleOfMedia = (media, plan) => {
  const t = media?.title || plan?.meta?.title || {}
  return t.userPreferred || t.english || t.romaji || t.native || ''
}

/**
 * Project schedules onto days [fromKey, toKey]. Each entry is one card.
 * @param {{
 *   plans: any[] | Record<string, any>,
 *   fromKey: string, toKey: string, nowMs: number, activeOwner: string | null,
 *   mediaOf?: (plan: any) => any,
 *   cursorOf?: (plan: any, media: any) => ReturnType<typeof resolvePlanCursor>,
 *   zeroOffsetOf?: (mediaId: number) => number,
 *   noteKeyOf?: (plan: any, media: any) => string,
 *   noteFilter?: string | ((meta: { noteKey: string }) => boolean)
 * }} o `noteFilter`: 'all', 'has_note', 'no_note', 'label:<key>' (animeNotesCore `matchesNoteFilter`) or a predicate.
 *   `planStates[id].entriesInRange` counts cards before the note filter.
 */
export function projectCalendarRange (o) {
  const { fromKey, toKey, nowMs, activeOwner } = o
  const mediaOf = o.mediaOf || ((p) => null)
  const cursorOf = o.cursorOf || ((p, m) => resolvePlanCursor({ plan: p, activeOwner, media: m }))
  const zeroOffsetOf = o.zeroOffsetOf || (() => 0)
  const prevWeekKey = localDateKey(addLocalDays(startOfLocalWeek(nowMs), -7))
  const nowWeekEndKey = localWeekBounds(nowMs).endKey
  const untilKey = toKey > nowWeekEndKey ? toKey : nowWeekEndKey
  const plans = (Array.isArray(o.plans) ? o.plans : Object.values(o.plans || {})).filter((p) => isPlanVisibleOnDevice(p, activeOwner))
  const entries = []
  const planStates = new Map()
  for (const plan of plans) {
    const media = mediaOf(plan)
    const info = cursorOf(plan, media) || { cursor: null }
    const noteKey = o.noteKeyOf ? String(o.noteKeyOf(plan, media) || '') : ''
    const walk = walkPlan(plan, { media, cursorInfo: info, nowMs, fromKey: prevWeekKey, untilKey })
    // Weeks before the previous one show watched history plus older missed slots that can still be marked watched.
    const history = fromKey < prevWeekKey
      ? walkPlan(plan, { media, cursorInfo: info, nowMs, fromKey, untilKey: prevWeekKey }).slots
        .filter((s) => s.dateKey < prevWeekKey && (s.state === 'done' || s.isPastMarkable || (s.state === 'missed' && s.readyCount > 0)))
        .map((s) => (s.state === 'missed'
          ? { ...s, state: 'superseded', epStart: null, epEnd: null, readyCount: 0, isPastMarkable: true, pastEpStart: s.epStart, pastEpEnd: s.epEnd, pastReadyCount: s.readyCount }
          : s))
      : []
    const totalEps = totalEpisodesOf(media, plan)
    const missedActive = walk.missedSlot != null
    const active = isPlanActive(plan, { nowMs, cursor: info.cursor, totalEps, missedActive })
    const zeroOffset = Number(zeroOffsetOf(plan.mediaId)) === 1 ? 1 : 0
    let count = 0
    const filterOk = typeof o.noteFilter === 'function' ? o.noteFilter({ noteKey }) : matchesNoteFilter({ noteKey }, o.noteFilter || 'all')
    const seenKeys = new Set()
    for (const s of [...history, ...walk.slots]) {
      if (s.dateKey < fromKey || s.dateKey > toKey) continue
      if (seenKeys.has(s.exKey)) continue
      seenKeys.add(s.exKey)
      count++
      if (!filterOk) continue
      const airedNow = s.epStart != null ? isEpisodeAiredBy(media, s.epStart, nowMs, nowMs) : false
      entries.push({
        key: `${plan.id}:${s.exKey}`,
        planId: plan.id,
        plan,
        media,
        mediaId: plan.mediaId,
        title: titleOfMedia(media, plan),
        noteKey,
        exKey: s.exKey,
        isExtra: s.isExtra,
        dateKey: s.dateKey,
        time: s.time,
        airsAtMs: s.slotMs,
        slotMs: s.slotMs,
        evalMs: s.evalMs,
        state: s.state,
        dimmed: s.state === 'done' || s.state === 'superseded' || s.state === 'completed',
        chip: s.state === 'missed' ? 'missed' : null,
        epStart: s.epStart ?? null,
        epEnd: s.epEnd ?? null,
        anyEpisodes: Boolean(s.anyEpisodes),
        readyCount: s.readyCount || 0,
        airedBySlot: (s.readyCount || 0) > 0,
        airedNow,
        episodeAirsAtMs: s.epStart != null ? episodeAirsAtMs(media, s.epStart, nowMs) : null,
        isMarkable: Boolean(s.isMarkable),
        isPastMarkable: Boolean(s.isPastMarkable),
        pastEpStart: s.pastEpStart ?? null,
        pastEpEnd: s.pastEpEnd ?? null,
        pastReadyCount: s.pastReadyCount || 0,
        isOtherAccount: Boolean(info.isOtherAccount),
        isLoadingList: Boolean(info.isLoadingList),
        isNotOnList: Boolean(info.isNotOnList),
        zeroOffset
      })
    }
    planStates.set(plan.id, { active, missedActive, cursor: info.cursor, cursorAfter: walk.cursorAfter, finished: walk.finished, entriesInRange: count, matchesFilter: filterOk, noteKey })
  }
  entries.sort(compareEntries)
  return { entries, planStates }
}

/** Within a day: "Anytime" first, then by time, then title, then schedule id. */
export function compareEntries (a, b) {
  if (a.dateKey !== b.dateKey) return a.dateKey < b.dateKey ? -1 : 1
  const au = a.airsAtMs == null
  const bu = b.airsAtMs == null
  if (au !== bu) return au ? -1 : 1
  if (!au && a.airsAtMs !== b.airsAtMs) return a.airsAtMs - b.airsAtMs
  const t = String(a.title || '').localeCompare(String(b.title || ''))
  if (t) return t
  return String(a.planId).localeCompare(String(b.planId)) || String(a.exKey).localeCompare(String(b.exKey))
}

/**
 * The seven columns of one local week (Monday first) for the Schedule's "My calendar".
 * @param {Omit<Parameters<typeof projectCalendarRange>[0], 'fromKey' | 'toKey'> & { weekStart: Date | number }} o
 */
export function projectCalendarWeek (o) {
  const bounds = localWeekBounds(o.weekStart)
  const { entries, planStates } = projectCalendarRange({ ...o, fromKey: bounds.startKey, toKey: bounds.endKey })
  const columns = []
  for (let i = 0; i < 7; i++) {
    const date = addLocalDays(bounds.start, i)
    const dateKey = localDateKey(date)
    columns.push({ date, dateKey, entries: entries.filter((e) => e.dateKey === dateKey) })
  }
  const hasActivePlans = [...planStates.values()].some((s) => s.active || s.entriesInRange > 0)
  return { columns, planStates, hasActivePlans, weekStart: bounds.start }
}

// ---------------------------------------------------------------------------------------------------------------------
// Marks & watchers
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The base of an exception being stamped over a slot: the moved day is kept, the time is frozen on 'done', and a
 * 'partial' keeps its time and (for an extra session) its episode count.
 */
export function carrySlotMeta (ex, key, action, plan) {
  const out = { action }
  if (ex?.toDate && isDateKey(ex.toDate)) out.toDate = ex.toDate
  if (action === 'done') {
    out.toTime = ex?.toTime !== undefined ? ex.toTime : (plan?.time ?? null)
  } else if (action === 'partial') {
    if (ex?.toTime !== undefined) out.toTime = ex.toTime
    if (String(key).startsWith('add:') && ex?.episodes !== undefined) out.episodes = ex.episodes
  }
  return out
}

/** The slot a watch at `eventMs` belongs to: one on the same day or inside its timed grace, else the newest Missed one. */
function slotForEvent (plan, media, cursor, eventMs, { allowMissed = true, group = false } = {}) {
  const eventKey = localDateKey(eventMs)
  const nextWeekEndKey = addDaysToKey(localWeekBounds(eventMs).endKey, 1)
  const walk = walkPlan(plan, { media, cursorInfo: { cursor }, nowMs: eventMs, fromKey: localDateKey(addLocalDays(startOfLocalWeek(eventMs), -7)), untilKey: nextWeekEndKey })
  const live = walk.slots.filter((s) => s.state !== 'done' && s.state !== 'superseded' && s.state !== 'completed' && s.epStart != null && s.readyCount > 0)
  if (group) {
    return live.find((s) => {
      if (s.slotMs == null) return s.state !== 'missed' && s.dateKey === eventKey
      return eventMs >= s.slotMs - GROUP_EARLY_MS && eventMs <= s.slotMs + graceMsOf(s, media) + GROUP_LATE_MS
    }) || null
  }
  const active = live.find((s) => s.state !== 'missed' && (s.dateKey === eventKey || (s.slotMs != null && eventMs >= s.slotMs && eventMs < s.slotMs + graceMsOf(s, media))))
  if (active) return active
  if (!allowMissed) return null
  return walk.missedSlot && walk.missedSlot.readyCount > 0 && walk.missedSlot.anchorMs <= eventMs ? walk.missedSlot : null
}

/**
 * The forward-only `'list'` watcher's decision for one observed list progress.
 * @returns {null | { lastSeen: number, stamp?: { exKey: string, exception: any } }}
 */
export function listProgressTransition ({ plan, media = null, liveProgress, prevSeen = null, eventMs, nowMs = Date.now(), activeOwner, isMarking = false, source = 'local' } = {}) {
  if (!plan || isMarking || plan.progressMode !== 'list' || !activeOwner || plan.owner !== activeOwner) return null
  if (liveProgress == null || liveProgress === '' || !Number.isFinite(Number(liveProgress))) return null
  const live = Number(liveProgress)
  if (source === 'remote' || prevSeen == null || live <= Number(prevSeen)) return { lastSeen: live }
  const prev = Number(prevSeen)
  const at = Number(eventMs) > 0 ? Number(eventMs) : nowMs
  const atKey = localDateKey(at)
  const exceptions = plan.exceptions || {}
  for (const [key, ex] of Object.entries(exceptions)) {
    if (!ex || (ex.action !== 'done' && ex.action !== 'partial')) continue
    const exStart = Number(ex.epStart)
    const exEnd = Number(ex.epEnd)
    if (ex.action === 'done') {
      if (exStart <= live && exEnd >= live) return { lastSeen: live }
      const doneSlot = buildSlot(plan, key, ex)
      if (doneSlot?.anyEpisodes && doneSlot.dateKey === atKey && exStart > 0 && live > exEnd && exStart <= live) {
        return {
          lastSeen: live,
          stamp: { exKey: key, exception: { ...carrySlotMeta(ex, key, 'done', plan), epStart: exStart, epEnd: live, updatedAt: nextFieldTimestamp(plan, ex.updatedAt, nowMs) } }
        }
      }
      continue
    }
    if (prev < exEnd && live >= exEnd) {
      return {
        lastSeen: live,
        stamp: { exKey: key, exception: { ...carrySlotMeta(ex, key, 'done', plan), epStart: exStart, epEnd: exEnd, updatedAt: nextFieldTimestamp(plan, ex.updatedAt, nowMs) } }
      }
    }
    if (exStart <= live && exEnd > live) return { lastSeen: live }
  }
  const slot = slotForEvent(plan, media, prev + 1, at)
  if (!slot || live < slot.epStart) return { lastSeen: live }
  const epEnd = slot.anyEpisodes ? Math.max(slot.epEnd, live) : slot.epEnd
  const action = live >= epEnd ? 'done' : 'partial'
  const ex = exceptions[slot.exKey]
  const epStart = ex?.action === 'partial' && ex.epStart != null ? Math.min(Number(ex.epStart), slot.epStart) : slot.epStart
  return {
    lastSeen: live,
    stamp: { exKey: slot.exKey, exception: { ...carrySlotMeta(ex, slot.exKey, action, plan), epStart, epEnd, updatedAt: nextFieldTimestamp(plan, ex?.updatedAt, nowMs) } }
  }
}

/**
 * Whether a card offers "Mark session watched", and why it is greyed out (the Section 5.6 table). `'plan'` schedules mark
 * the schedule only; `'list'` schedules write the list, so they need the owning account, a connection and loaded lists.
 * @param {any} entry a projected card (`isMarkable`, `readyCount`, `plan`)
 * @param {{ activeOwner?: string | null, signedIn?: boolean, isAniAuth?: boolean, viewerId?: any, aniListsReady?: boolean, offline?: boolean }} [ctx]
 * @returns {{ visible: boolean, disabled: boolean, reason: string | null }}
 */
export function markActionState (entry, { activeOwner = null, signedIn = false, isAniAuth = false, viewerId = null, aniListsReady = false, offline = false } = {}) {
  const canMarkNow = Boolean(entry?.isMarkable) && (Number(entry?.readyCount) || 0) > 0
  const canMarkPast = !canMarkNow && Boolean(entry?.isPastMarkable) && (Number(entry?.pastReadyCount ?? entry?.readyCount) || 0) > 0
  const visible = canMarkNow || canMarkPast
  if (!visible) return { visible: false, disabled: true, reason: null }
  const plan = entry.plan
  if (!plan || plan.progressMode !== 'list') return { visible: true, disabled: false, reason: null }
  if (plan.owner === 'local' && activeOwner !== 'local') return { visible: true, disabled: true, reason: 'Signed-out list' }
  if (signedIn && (viewerId == null || viewerId === '')) return { visible: true, disabled: true, reason: 'Loading…' }
  if (!plan.owner || activeOwner !== plan.owner) return { visible: true, disabled: true, reason: 'Other account' }
  if (signedIn && offline) return { visible: true, disabled: true, reason: 'Offline' }
  if (isAniAuth && !aniListsReady) return { visible: true, disabled: true, reason: 'Loading…' }
  return { visible: true, disabled: false, reason: null }
}

// ---------------------------------------------------------------------------------------------------------------------
// Unmatched-file title matching (for 'plan' schedules when a local file wasn't linked to AniList)
// ---------------------------------------------------------------------------------------------------------------------

/** Normalize a show or file title for loose alphanumeric comparison. */
export function normalizeWatchTitle (raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}/g, ' ')
    .replace(/\.(mkv|mp4|avi|webm|mov|m4v|ts)$/i, '')
    .replace(/\b(?:s\d{1,2}\s*e\d{1,4}|ep\.?\s*\d{1,4}|episode\s*\d{1,4}|1080p|720p|480p|2160p|4k|x264|x265|hevc|av1|flac|aac|10bit|bluray|bdrip|webrip|web-dl)\b/gi, ' ')
    .replace(/[^a-z0-9\u3040-\u30ff\u3400-\u9fff]+/g, ' ')
    .trim()
}

/**
 * Extract `{ titleKey, episode, episodeRange }` from an unmatched playback progress record (`name` only).
 * @param {any} record
 * @returns {{ titleKey: string, episode: number, episodeRange?: { first: number, last: number } } | null}
 */
export function parseUnmatchedProgressRecord (record) {
  const rawName = String(record?.name || '').trim()
  if (!rawName) return null
  const stripped = rawName
    .replace(/\.(mkv|mp4|avi|webm|mov|m4v|ts)$/i, '')
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  let ep = null
  let episodeRange = null
  let titlePart = stripped

  // Range: "Title - 01~02", "Title E01-E02", "Title S1 E01-02", or anitomy array join "Title E01,02"
  const rangeMatch = stripped.match(/^(.*?)(?:\s+-\s+|\s+(?:s\d{1,2}\s*)?(?:ep?\.?|episode)\s*)(\d{1,4})\s*(?:~|-|,|to)\s*(?:e(?:p\.?)?)?(\d{1,4})\b/i)
  if (rangeMatch) {
    const first = Number(rangeMatch[2])
    const last = Number(rangeMatch[3])
    if (Number.isInteger(first) && Number.isInteger(last) && first >= 0 && last > first && last - first < MAX_EPISODES_PER_SESSION) {
      titlePart = rangeMatch[1]
      ep = first
      episodeRange = { first, last }
    }
  }
  if (ep == null) {
    const singleMatch = stripped.match(/^(.*?)(?:\s+(?:s\d{1,2}\s*)?(?:ep?\.?|episode)\s*|\s+-\s+)(\d{1,4})(?:\s*v\d+)?(?:\s|$)/i)
    if (singleMatch) {
      const n = Number(singleMatch[2])
      if (Number.isInteger(n) && n >= 0) {
        titlePart = singleMatch[1]
        ep = n
      }
    }
  }
  if (ep == null) return null
  const titleKey = normalizeWatchTitle(titlePart)
  if (titleKey.length < 3) return null
  return { titleKey, episode: ep, ...(episodeRange ? { episodeRange } : {}) }
}

/**
 * Match an unmatched local playback record against eligible `'plan'` schedules by normalized title.
 * Returns null if zero or ambiguous (>1 show) matches occur.
 * @param {any} record
 * @param {any[]} plans
 * @param {(plan: any) => any} [mediaOf]
 */
export function matchUnmatchedTitleToPlan (record, plans, mediaOf = () => null) {
  const parsed = parseUnmatchedProgressRecord(record)
  if (!parsed) return null
  const exact = []
  const fuzzy = []
  for (const plan of plans || []) {
    if (!plan || plan.progressMode !== 'plan') continue
    const media = mediaOf(plan)
    const titles = [
      media?.title?.userPreferred,
      media?.title?.english,
      media?.title?.romaji,
      media?.title?.native,
      ...(Array.isArray(media?.synonyms) ? media.synonyms : []),
      plan.meta?.title?.userPreferred,
      plan.meta?.title?.english,
      plan.meta?.title?.romaji,
      plan.meta?.title?.native
    ].map(normalizeWatchTitle).filter((t) => t.length >= 3)
    let matchedExact = false
    let matchedFuzzy = false
    for (const t of titles) {
      if (t === parsed.titleKey) {
        matchedExact = true
        break
      }
      if (parsed.titleKey.length >= 4 && t.length >= 4 && (t.includes(parsed.titleKey) || parsed.titleKey.includes(t))) {
        matchedFuzzy = true
      }
    }
    if (matchedExact) exact.push(plan)
    else if (matchedFuzzy) fuzzy.push(plan)
  }
  const winners = exact.length ? exact : fuzzy
  const uniqueShows = new Set(winners.map((p) => p.mediaId))
  if (uniqueShows.size !== 1) return null
  return {
    plans: winners,
    mediaId: winners[0].mediaId,
    episode: parsed.episode,
    ...(parsed.episodeRange ? { episodeRange: parsed.episodeRange } : {})
  }
}

/** The completion share a calendar match needs: the player setting, capped at 70% (external players stop early). */
export function playbackThreshold (settingPercent) {
  return Math.min((Number(settingPercent) || 85) / 100, 0.70)
}

/**
 * Whether one playback record newly crossed the threshold (upward crossing only, so the 10-second ticks near the end of
 * a rewatched episode never count again).
 */
export function crossedThreshold (record, seenRatio, threshold, floorMs) {
  if (!record) return false
  const dur = Number(record.safeduration ?? record.duration)
  if (!(dur > 60)) return false
  const ratio = record.ratio != null ? Number(record.ratio) : Number(record.currentTime) / dur
  if (!(Number(record.updatedAt) > Number(floorMs || 0))) return false
  return (Number(seenRatio) || 0) < threshold && ratio >= threshold
}

/**
 * The `'plan'` playback watcher's decision for one watch event.
 * @param {{
 *   plan: any, media?: any, eventMs: number, episode: number,
 *   records: Record<number, { currentTime?: number, ratio?: number, safeduration?: number, updatedAt: number }>,
 *   seenRatios?: Record<number, number>, threshold: number, isGroup?: boolean, floorMs?: number
 * }} o `records` and `seenRatios` are keyed by list episode.
 * @returns {null | { nextEpisode: number, stamp?: { exKey: string, exception: any }, kind: 'done' | 'partial' | 'offday', matched: number[] }}
 */
export function matchPlaybackToSession (o) {
  const { plan, media = null, eventMs, threshold } = o
  if (!plan || plan.progressMode !== 'plan' || !(Number(eventMs) > 0)) return null
  const seen = o.seenRatios || {}
  const records = o.records || {}
  const floor = o.floorMs != null ? Number(o.floorMs) : Math.max(Number(plan.createdAt) || 0, Number(plan.nextEpisodeUpdatedAt) || 0)
  const qualifies = (ep) => crossedThreshold(records[ep], seen[ep], threshold, floor)
  const next = Math.max(1, Number(plan.nextEpisode) || 1)
  if (!qualifies(Number(o.episode))) return null
  const slot = slotForEvent(plan, media, next, eventMs, { group: Boolean(o.isGroup) })
  if (slot) {
    const scanStart = Math.max(slot.epStart, next)
    let ep = scanStart
    const matched = []
    while (qualifies(ep) && (slot.anyEpisodes ? (ep === scanStart || localDateKey(Number(records[ep].updatedAt)) === slot.dateKey) : ep <= slot.epEnd)) {
      matched.push(ep)
      ep++
    }
    if (!matched.length) return null
    const epEnd = slot.anyEpisodes ? matched[matched.length - 1] : slot.epEnd
    const action = slot.anyEpisodes || ep > slot.epEnd ? 'done' : 'partial'
    const ex = plan.exceptions?.[slot.exKey]
    const epStart = ex?.action === 'partial' && ex.epStart != null ? Math.min(Number(ex.epStart), slot.epStart) : slot.epStart
    return {
      kind: action,
      nextEpisode: ep,
      matched,
      stamp: { exKey: slot.exKey, exception: { ...carrySlotMeta(ex, slot.exKey, action, plan), epStart, epEnd, updatedAt: nextFieldTimestamp(plan, ex?.updatedAt, eventMs) } }
    }
  }
  const dayKey = localDateKey(eventMs)
  for (const [key, ex] of Object.entries(plan.exceptions || {})) {
    if (ex?.action !== 'done' || !(Number(ex.epStart) > 0) || !(Number(ex.epEnd) > 0)) continue
    const doneSlot = buildSlot(plan, key, ex)
    if (!doneSlot?.anyEpisodes || doneSlot.dateKey !== dayKey || Number(ex.epEnd) !== next - 1) continue
    let ep = next
    const matched = []
    while (qualifies(ep) && (ep === next || localDateKey(Number(records[ep].updatedAt)) === dayKey)) {
      matched.push(ep)
      ep++
    }
    if (!matched.length) break
    const epEnd = matched[matched.length - 1]
    return {
      kind: 'done',
      nextEpisode: ep,
      matched,
      stamp: { exKey: key, exception: { ...carrySlotMeta(ex, key, 'done', plan), epStart: Number(ex.epStart), epEnd, updatedAt: nextFieldTimestamp(plan, ex.updatedAt, eventMs) } }
    }
  }
  if (o.isGroup) return null
  // A solo watch on a day without a session moves the next episode on, counting only that day's watches.
  let ep = next
  const matched = []
  while (qualifies(ep) && localDateKey(Number(records[ep].updatedAt)) === dayKey) { matched.push(ep); ep++ }
  if (!matched.length) return null
  return { kind: 'offday', nextEpisode: ep, matched }
}

// ---------------------------------------------------------------------------------------------------------------------
// Words: reminders and copied text
// ---------------------------------------------------------------------------------------------------------------------

/** "Episode 5", "Episode 5+", "Episodes 5-6", "Movie" (list episodes shifted by the Episode 0 offset). */
export function episodeWords (entry, { movie = false } = {}) {
  if (movie) return 'Movie'
  if (entry?.epStart == null) return ''
  const z = Number(entry.zeroOffset) === 1 ? 1 : 0
  const a = entry.epStart - z
  const b = (entry.epEnd ?? entry.epStart) - z
  if (b > a) return `Episodes ${a}-${b}`
  const totalEps = totalEpisodesOf(entry.media, entry.plan)
  if (entry.anyEpisodes && entry.state !== 'done' && (totalEps == null || entry.epStart < totalEps)) return `Episode ${a}+`
  return `Episode ${a}`
}

/**
 * Session reminders, 15 minutes ahead of each timed session that still has something to watch. Each carries its dedupe
 * key `${plan.id}:${exKey}:${slotMs}`.
 * @param {{ entries: any[], nowMs: number, untilMs?: number, peopleOf?: (entry: any) => string[] }} o
 */
export function buildReminderItems ({ entries, nowMs, untilMs = nowMs + WEEK_MS, peopleOf = null }) {
  const out = []
  for (const e of entries || []) {
    if (e.slotMs == null) continue
    if (e.state === 'done' || e.state === 'superseded' || e.state === 'completed' || e.state === 'missed') continue
    const mediaStatus = e.media?.status || e.plan?.meta?.status
    const eligible = (e.epStart != null && e.readyCount > 0) || (e.isOtherAccount && mediaStatus !== 'NOT_YET_RELEASED')
    if (!eligible) continue
    const fireAtMs = e.slotMs - REMINDER_LEAD_MS
    if (e.slotMs + REMINDER_LATE_MS < nowMs || fireAtMs > untilMs) continue
    const movie = isSingleSitting(e.media, e.plan) && (e.media?.format || e.plan?.meta?.format) === 'MOVIE'
    const what = e.isOtherAccount ? 'Watch session' : episodeWords(e, { movie })
    const people = peopleOf ? (peopleOf(e) || []) : []
    let body = `${what} at ${humanTime(e.slotMs)}`
    if (people.length) body += ` · With ${people.join(', ')}`
    out.push({
      id: `${e.planId}:${e.exKey}:${e.slotMs}`,
      planId: e.planId,
      exKey: e.exKey,
      mediaId: e.mediaId,
      slotMs: e.slotMs,
      fireAtMs,
      title: e.title || 'My calendar',
      body
    })
  }
  out.sort((a, b) => a.fireAtMs - b.fireAtMs || a.id.localeCompare(b.id))
  return out
}

/** The people a note names ("With Sarah, Alex"). @param {string} note */
export function peopleOfNote (note) {
  return parseAnimeNote(note).people
}

/**
 * One week of "My calendar" as plain text to paste anywhere.
 * @param {{ columns: Array<{ date: Date, entries: any[] }>, weekStart: Date | number, filterLabel?: string }} o
 */
export function formatCalendarWeekText ({ columns, weekStart, filterLabel = '' }) {
  const bounds = localWeekBounds(weekStart)
  let head = `My calendar (${humanDayRange(bounds.start, addLocalDays(bounds.start, 6))})`
  if (filterLabel) head += ` · ${filterLabel}`
  const lines = [head]
  for (const col of columns || []) {
    const items = (col.entries || []).filter((e) => e.state !== 'superseded' && e.state !== 'completed')
    if (!items.length) continue
    lines.push('')
    lines.push(`${humanWeekday(col.date)}, ${humanMonthDay(col.date)}`)
    for (const e of items) {
      const when = e.airsAtMs == null ? 'Anytime' : humanTime(e.airsAtMs)
      const movie = (e.media?.format || e.plan?.meta?.format) === 'MOVIE'
      const what = e.isOtherAccount || e.isLoadingList || e.isNotOnList ? '' : episodeWords(e, { movie })
      lines.push(`${when} ${e.title || ''}${what ? ` · ${what}` : ''}`.trimEnd())
    }
  }
  return lines.join('\n')
}
