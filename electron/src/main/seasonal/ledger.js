import { app } from 'electron'
import { join } from 'node:path'
import { writeFileSync, renameSync, mkdirSync } from 'node:fs'
import Debug from 'debug'
import { mergePrivatelyAvailable } from '../../../../common/modules/seasonal/grab/privateAvailability.js'
import { GRAB_ROW_MAX_AGE_MS, rowStands } from '../../../../common/modules/seasonal/grab/rowAge.js'
import { moveLedger } from '../../../../common/modules/seasonal/grab/oldNumbers.js'
import { readJsonKept } from '../atomicJson.js'
const debug = Debug('ui:seasonal:ledger')

const HASH_MAX_AGE_MS = 45 * 24 * 60 * 60 * 1000
/**
 * A release given up for moving nothing is left out of automatic picks for a day, not for 45: a connection that let nothing through
 * for a while says nothing about the release (common/modules/seasonal/grab/hashRematch.js GIVE_UP_REOPEN_MS is the same day).
 */
export const STUCK_MAX_AGE_MS = 24 * 60 * 60 * 1000
/**
 * "Not wanted" written because a download was removed in Downloads (or one of its episodes stopped) stands for 30 days. Removing a
 * download says "not this, not now" (a wrong release, a stuck one, space needed); it was kept for good with nothing on screen
 * saying so. A file the viewer deleted in the Library ('deleted') stays not wanted until they download the episode by hand.
 * Either is cleared by a hand download or Retry (owner 2026-11-11: "doing anything as final is scary").
 */
export const REMOVED_DECLINE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
// How long an episode's record stands when nothing touches it, and whether a row is within that age: rowAge.js, the one place
// the record and the automatic check both read it from.
export { GRAB_ROW_MAX_AGE_MS }
/** Whether a "not wanted" record still stands. @param {{ at?: number, reason?: string } | undefined} decline @param {number} [now] */
function declineStands (decline, now = Date.now()) {
  if (!decline) return false
  return decline.reason !== 'removed' || now - (Number(decline.at) || 0) <= REMOVED_DECLINE_MAX_AGE_MS
}

function ledgerPath () {
  return join(app.getPath('userData'), 'seasonal', 'ledger.json')
}

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const isSafeKey = (k) => typeof k === 'string' && k.length > 0 && !UNSAFE_KEYS.has(k)

function toNullProtoMap (src) {
  const out = Object.create(null)
  if (!src || typeof src !== 'object') return out
  for (const [k, v] of Object.entries(src)) {
    if (!isSafeKey(k)) continue
    out[k] = v
  }
  return out
}

function toNullProtoNestedMap (src) {
  const out = Object.create(null)
  if (!src || typeof src !== 'object') return out
  for (const [k, v] of Object.entries(src)) {
    if (!isSafeKey(k) || !v || typeof v !== 'object') continue
    out[k] = toNullProtoMap(v)
  }
  return out
}

function emptyLedger () {
  return {
    seenHashes: Object.create(null),
    seenFor: Object.create(null),
    stuckHashes: Object.create(null),
    seenGuids: Object.create(null),
    grabs: Object.create(null),
    declined: Object.create(null),
    fromZero: Object.create(null)
  }
}

/** @type {ReturnType<typeof emptyLedger>} */
let cache = emptyLedger()
let loaded = false
/** The file is there but could not be read (another program holds it): nothing is written over it, and it is asked for again at every use. */
let unread = false
/** What was recorded meanwhile, recorded again on top of the file once it can be read. @type {Array<() => void>} */
const recordedMeanwhile = []

/** Whether the record could not be read: what it says of an episode (also "not wanted") is not known then. */
export function ledgerUnread () {
  loadLedger()
  return unread
}

/** @param {() => void} change */
function doAgainOnceRead (change) {
  if (unread) recordedMeanwhile.push(change)
}

/**
 * Before the one-day rule, a release given up for moving nothing was marked among the "tried" ones, with their 45 days. The marks
 * a record still names (an episode whose last try ended that way) are moved under the one-day rule with the time they were made,
 * so one older than a day no longer leaves its release out (coordinator 2026-11-12: the same rule for old and new marks).
 * @param {{ seenHashes?: Record<string, number>, stuckHashes?: Record<string, number>, grabs?: Record<string, any> }} ledger
 * @returns {number} how many marks were moved
 */
export function moveOldStuckMarks (ledger) {
  let moved = 0
  for (const row of Object.values(ledger?.grabs || {})) {
    const hash = row?.hash
    if (!hash || row.reason !== 'dead_swarm' || !['failed', 'skipped'].includes(row.status) || !ledger.seenHashes?.[hash]) continue
    ledger.stuckHashes ||= {}
    ledger.stuckHashes[hash] ??= ledger.seenHashes[hash]
    delete ledger.seenHashes[hash]
    moved++
  }
  return moved
}

/**
 * A built-in Usenet download lives as long as the page that started it. A record that still names one of an earlier run, or of a
 * page that was loaded again, says that it was cut off; the app looks at the episode again (client.js).
 * @param {Record<string, any>} grabs @param {(id: string) => boolean} [isOver] which downloads; all of them without it
 * @returns {number} how many records changed
 */
function cutOffUsenetRows (grabs, isOver = () => true) {
  let changed = 0
  for (const [key, row] of Object.entries(grabs)) {
    if (!row?.usenetJob || !isOver(row.usenetJob)) continue
    grabs[key] = { ...row, status: 'failed', reason: 'enqueue_failed', detail: { cause: 'usenet_interrupted' }, usenetJob: null, updatedAt: Date.now() }
    changed++
  }
  return changed
}

/** The page that ran these built-in Usenet downloads is gone. @param {Set<string>} ids */
export function usenetJobsCutOff (ids) {
  loadLedger()
  if (cutOffUsenetRows(cache.grabs, (id) => ids.has(id))) saveLedger()
}

export function loadLedger () {
  if (loaded && !unread) return cache
  const { data: raw, unread: still } = readJsonKept(ledgerPath(), { tries: loaded ? 1 : 3 })
  loaded = true
  unread = still
  if (still) {
    debug('the record could not be read; it is asked for again')
    return cache
  }
  if (raw) {
    cache = {
      seenHashes: toNullProtoMap(raw.seenHashes),
      seenFor: toNullProtoNestedMap(raw.seenFor),
      stuckHashes: toNullProtoMap(raw.stuckHashes),
      seenGuids: toNullProtoMap(raw.seenGuids),
      grabs: toNullProtoMap(raw.grabs),
      declined: toNullProtoMap(raw.declined),
      fromZero: toNullProtoMap(raw.fromZero)
    }
    moveOldStuckMarks(cache)
    cutOffUsenetRows(cache.grabs) // what this run recorded comes on top, below
  }
  pruneLedger()
  for (const change of recordedMeanwhile.splice(0)) change()
  return cache
}

export function saveLedger () {
  if (unread) return
  try {
    const dir = join(app.getPath('userData'), 'seasonal')
    mkdirSync(dir, { recursive: true })
    // Compact: the file is rewritten synchronously in the main process, and indentation doubled its size.
    // Written beside the ledger and renamed over it: a crash mid-write leaves the last whole file, not an empty one that
    // forgets every "don't fetch again" and lets deleted episodes download again.
    const tmp = `${ledgerPath()}.tmp`
    writeFileSync(tmp, JSON.stringify(cache), 'utf8')
    renameSync(tmp, ledgerPath())
  } catch (e) {
    debug('save failed', e)
  }
}

export function pruneLedger (now = Date.now()) {
  // Seen hashes and seen guids age out alike.
  for (const seen of [cache.seenHashes || {}, cache.seenGuids || {}]) {
    for (const [k, ts] of Object.entries(seen)) {
      if (now - Number(ts) > HASH_MAX_AGE_MS) delete seen[k]
    }
  }
  for (const [k, ts] of Object.entries(cache.stuckHashes || {})) {
    if (now - Number(ts) > STUCK_MAX_AGE_MS) delete cache.stuckHashes[k]
  }
  // Which episodes a release was taken for goes with the release's own mark, and each episode's note by the same age.
  for (const [hash, episodes] of Object.entries(cache.seenFor || {})) {
    for (const [key, ts] of Object.entries(episodes || {})) if (now - Number(ts) > HASH_MAX_AGE_MS) delete episodes[key]
    if (!cache.seenHashes?.[hash] || !Object.keys(episodes || {}).length) delete cache.seenFor[hash]
  }
  for (const [k, decline] of Object.entries(cache.declined || {})) {
    if (!declineStands(decline, now)) delete cache.declined[k]
  }
  for (const [k, row] of Object.entries(cache.grabs || {})) {
    if (!rowStands(row, now)) delete cache.grabs[k]
  }
}

/**
 * Drop grab rows for episodes the user has already progressed past. Returns whether any row went.
 * @param {Record<number, number>} progressById anilistId → list progress
 * @returns {boolean}
 */
export function pruneGrabsByProgress (progressById = {}) {
  loadLedger()
  doAgainOnceRead(() => pruneGrabsByProgress(progressById))
  let changed = false
  for (const key of Object.keys(cache.grabs || {})) {
    const [idStr, epStr] = key.split(':')
    const id = Number(idStr)
    const ep = Number(epStr)
    const progress = progressById[id]
    if (progress == null || !Number.isFinite(ep)) continue
    if (ep <= progress) {
      delete cache.grabs[key]
      changed = true
    }
  }
  if (changed) saveLedger()
  return changed
}

/**
 * These shows are now known to have an episode 0: what was recorded of them by AniList's count is moved to their own numbers
 * (oldNumbers.js), once for each show (`fromZero` in the record). Returns whether any was new.
 * @param {{ ids?: number[], served?: boolean }} shows
 */
export function countFromZero ({ ids = [], served = false } = {}) {
  loadLedger()
  doAgainOnceRead(() => countFromZero({ ids, served }))
  const now = new Set((Array.isArray(ids) ? ids : []).map(Number).filter((id) => Number.isSafeInteger(id) && id > 0 && !cache.fromZero[id]))
  if (!now.size) return false
  moveLedger(cache, now, served === true)
  for (const id of now) cache.fromZero[id] = 1
  saveLedger()
  return true
}

/** The episodes a release was taken for (`seenFor`): one note per show and episode. @param {string} hash @param {string} key */
function noteSeenFor (hash, key, now = Date.now()) {
  if (!isSafeKey(hash) || !isSafeKey(key)) return
  if (!cache.seenFor) cache.seenFor = Object.create(null)
  if (!Object.hasOwn(cache.seenFor, hash) || !cache.seenFor[hash] || typeof cache.seenFor[hash] !== 'object') {
    cache.seenFor[hash] = Object.create(null)
  }
  cache.seenFor[hash][key] = now
}

/**
 * Forget that a release was taken for one episode (or, with no key, for any). The release's own mark goes when no episode
 * holds it any more.
 * @param {string} hash @param {string | null} [key]
 */
function forgetSeen (hash, key = null) {
  if (!isSafeKey(hash)) return
  const episodes = cache.seenFor && Object.hasOwn(cache.seenFor, hash) ? cache.seenFor[hash] : null
  if (episodes && key != null && isSafeKey(key)) {
    delete episodes[key]
    if (Object.keys(episodes).length) return
  }
  if (cache.seenFor) delete cache.seenFor[hash]
  delete cache.seenHashes[hash]
}

/**
 * Whether a release was already taken, so the next pick leaves it out.
 *
 * Asked for an episode (`at`), it answers for THAT episode: a release that holds several episodes (a pack) and was taken for
 * one of them is not "already taken" for the next. It used to be, for 45 days: the next episode then got another release, or
 * nothing when the pack was the only one (owner 2026-11-11: "doing anything as final is scary"; audit row A17). A mark from
 * before this (no note of its episodes) counts for the episodes whose record still names the release.
 * A release whose download moved nothing is left out for every episode, for a day.
 * @param {string} hash
 * @param {{ anilistId: number | string, episode: number | string } | null} [at]
 */
export function isSeenHash (hash, at = null) {
  if (!isSafeKey(hash)) return false
  loadLedger()
  // Stuck a moment ago: read by its age each time, so the app need not restart for it to come back.
  const stuckAt = (cache.stuckHashes && Object.hasOwn(cache.stuckHashes, hash)) ? (Number(cache.stuckHashes[hash]) || 0) : 0
  if (stuckAt && Date.now() - stuckAt <= STUCK_MAX_AGE_MS) return true
  if (!Object.hasOwn(cache.seenHashes, hash) || !cache.seenHashes[hash]) return false
  if (!at || at.anilistId == null || at.episode == null) return true
  const key = `${at.anilistId}:${at.episode}`
  const episodes = cache.seenFor && Object.hasOwn(cache.seenFor, hash) ? cache.seenFor[hash] : null
  if (episodes && Object.keys(episodes).length) return Boolean(Object.hasOwn(episodes, key) && episodes[key])
  return String(cache.grabs[key]?.hash || '').toLowerCase() === String(hash).toLowerCase()
}

export function isClaimed (anilistId, episode) {
  loadLedger()
  const ev = cache.grabs[`${anilistId}:${episode}`]
  // Claim only after torrent accepted — matched/failed/skipped stay retriable. A row nothing touched for `GRAB_ROW_MAX_AGE_MS`
  // claims nothing any more (read each time, so the app need not restart for it).
  return !!ev && ['queued', 'downloading', 'ready'].includes(ev.status) && rowStands(ev)
}

export function getGrab (anilistId, episode) {
  loadLedger()
  return cache.grabs[`${anilistId}:${episode}`] || null
}

export function markSeen (item) {
  loadLedger()
  doAgainOnceRead(() => markSeen(item))
  const now = Date.now()
  if (isSafeKey(item?.infoHash)) {
    cache.seenHashes[item.infoHash] = now
    if (item.anilistId != null && item.episode != null) noteSeenFor(item.infoHash, `${item.anilistId}:${item.episode}`, now)
  }
  if (isSafeKey(item?.guid)) cache.seenGuids[item.guid] = now
  saveLedger()
}

/**
 * @param {import('../../../../common/modules/seasonal/grab/types.js').GrabEvent} event
 */
export function upsertGrab (event) {
  loadLedger()
  doAgainOnceRead(() => upsertGrab(event))
  if (event.anilistId == null || event.episode == null) return
  const key = `${event.anilistId}:${event.episode}`
  const now = Date.now()
  // `updatedAt` moves on every sweep; the pending-decisions banner needs when this episode was
  // first tried (`decisionClock`), so that is kept from the row's first write onwards.
  // An earlier one named with the event is taken: a retry by hand starts the row anew (client.js `retryGrab`).
  const firstAttemptAt = Math.min(Number(cache.grabs[key]?.firstAttemptAt) || now, Number(event.firstAttemptAt) || now)
  // What is on disk for this row and its hash, without the clock: a sweep re-recording the same refusal changes nothing worth a write.
  const sameRow = (row) => JSON.stringify(row ? { ...row, updatedAt: 0 } : null)
  const before = sameRow(cache.grabs[key])
  const seenBefore = event.hash ? !!cache.seenHashes[event.hash] : null
  const next = { ...cache.grabs[key], ...event, firstAttemptAt, updatedAt: now }
  // Private-tracker-only releases accumulate per episode (one per hash, newest first) and are
  // re-sanitized here, so a malformed renderer event can never store more than a tracker host.
  if (event.privatelyAvailable !== undefined || next.privatelyAvailable !== undefined) {
    const merged = mergePrivatelyAvailable(cache.grabs[key]?.privatelyAvailable, event.privatelyAvailable)
    if (merged.length) next.privatelyAvailable = merged
    else delete next.privatelyAvailable
  }
  // The walk's "possibly inaccurate" records are the server's now (POST /rank `sections.possible`): an old row's are dropped.
  delete next.possiblyInaccurate
  // Allow callers to clear reason (e.g. resume after pause)
  if (event.reason == null || event.reason === '') delete next.reason
  cache.grabs[key] = next
  // Only burn hash after the torrent is actively downloading / ready — not on optimistic "queued".
  if (isSafeKey(event.hash) && ['downloading', 'ready'].includes(event.status)) {
    cache.seenHashes[event.hash] = Date.now()
    noteSeenFor(event.hash, key)
  }
  // Allow retry after failed / skipped claims — except a swarm we already watched move
  // nothing. Un-burning that hash would let the picker hand back the same dead torrent
  // on the very next pass, which is a loop rather than a retry.
  if (isSafeKey(event.hash) && (event.status === 'failed' || event.status === 'skipped')) {
    forgetSeen(event.hash, key)
    if (event.reason === 'dead_swarm') (cache.stuckHashes ||= Object.create(null))[event.hash] = Date.now()
    else if (cache.stuckHashes) delete cache.stuckHashes[event.hash]
  }
  // The row in memory always carries the new updatedAt (orphan ages read it); the file is rewritten only when something else moved.
  if (sameRow(next) !== before || (isSafeKey(event.hash) ? !!cache.seenHashes[event.hash] : null) !== seenBefore || (isSafeKey(event.hash) && event.reason === 'dead_swarm')) saveLedger()
}

export function dismissGrab (anilistId, episode) {
  loadLedger()
  doAgainOnceRead(() => dismissGrab(anilistId, episode))
  const key = `${anilistId}:${episode}`
  const prev = cache.grabs[key]
  if (prev) {
    if (prev.hash) { forgetSeen(prev.hash, key); delete cache.stuckHashes?.[prev.hash] }
    delete cache.grabs[key]
    saveLedger()
  }
}

/**
 * Record that the user deliberately does not want this episode fetched.
 *
 * Kept in its own map, not in `grabs`, for two reasons: `dismissGrab` deletes grab
 * rows as routine housekeeping (a torrent going away), and `pruneGrabsByProgress`
 * clears them once the user watches past the episode. A decline has to outlive both,
 * or AutoGrab simply re-downloads what the user just deleted.
 * @param {number} anilistId
 * @param {number} episode
 * @param {string} [reason]
 */
export function declineGrab (anilistId, episode, reason = 'user') {
  loadLedger()
  doAgainOnceRead(() => declineGrab(anilistId, episode, reason))
  if (anilistId == null || episode == null) return
  const key = `${anilistId}:${episode}`
  const prev = cache.grabs[key]
  if (prev?.hash) { forgetSeen(prev.hash, key); delete cache.stuckHashes?.[prev.hash] }
  delete cache.grabs[key]
  cache.declined[key] = { at: Date.now(), reason }
  saveLedger()
}

/**
 * What an episode's record says when its download is not the removed one's business: another release runs or is there, or the removed
 * one had been given up already, and clearing it away must not stop the next.
 * @param {any} row
 */
const standsApart = (row) => !!row && (row.reason === 'dead_swarm' || ['matched', 'queued', 'downloading', 'ready', 'queued_nzb'].includes(row.status))

/**
 * Not wanted any more: every episode taken from this download (or only `episode`), and `target`, the one it was started for by hand:
 * such a download has no record, so the next check fetched its episode again.
 * @param {string} hash
 * @param {{ episode?: number | null, reason?: string, target?: { anilistId?: number, episode?: number } | null, now?: number }} [o]
 * @returns {number} how many episodes were recorded
 */
function declineHash (hash, { episode = null, reason = 'removed', target = null, now = Date.now() } = {}) {
  const wanted = String(hash || '').toLowerCase()
  if (!wanted) return 0
  let count = 0
  const decline = (/** @type {string} */ key) => {
    delete cache.grabs[key]
    cache.declined[key] = { at: now, reason }
    forgetSeen(wanted, key)
    count++
  }
  for (const [key, row] of Object.entries(cache.grabs)) {
    if (String(row?.hash || '').toLowerCase() !== wanted || row.reason === 'dead_swarm') continue
    if (episode != null && Number(row.episode) !== Number(episode)) continue
    decline(key)
  }
  if (Number(target?.anilistId) > 0 && target?.episode != null && Number.isFinite(Number(target.episode))) {
    const key = `${Number(target.anilistId)}:${Number(target.episode)}`
    if (!standsApart(cache.grabs[key]) && !declineStands(cache.declined[key], now)) decline(key)
  }
  return count
}

/**
 * Decline many episodes or hashes in one pass with a single disk write (`saveLedger`).
 * @param {Array<{ anilistId?: number, episode?: number, infoHash?: string, reason?: string, target?: { anilistId: number, episode: number } | null }>} items
 *   `target`, beside an `infoHash`: the episode that download was started for (`declineHash`)
 * @returns {number}
 */
export function declineGrabs (items = []) {
  loadLedger()
  doAgainOnceRead(() => declineGrabs(items))
  if (!Array.isArray(items) || !items.length) return 0
  const now = Date.now()
  let count = 0
  for (const item of items) {
    if (!item) continue
    const reason = item.reason || 'user'
    if (item.infoHash) {
      count += declineHash(item.infoHash, { episode: item.episode, reason: item.reason || 'removed', target: item.target, now })
    } else if (item.anilistId != null && item.episode != null) {
      const key = `${item.anilistId}:${item.episode}`
      const prev = cache.grabs[key]
      if (prev?.hash) { forgetSeen(prev.hash, key); delete cache.stuckHashes?.[prev.hash] }
      delete cache.grabs[key]
      cache.declined[key] = { at: now, reason }
      count++
    }
  }
  if (count) saveLedger()
  return count
}

/**
 * The viewer removed a torrent in Downloads: every episode AutoGrab took from it (or only `episode`) is recorded as not wanted,
 * as `declineGrab` records a file deleted in the Library, so the next check does not download it again. A release AutoGrab
 * already gave up for moving nothing is left alone: clearing the stuck torrent away must not stop the next release.
 * @param {string} hash
 * @param {{ episode?: number | null, reason?: string }} [o]
 * @returns {number} how many episodes were recorded
 */
export function declineGrabsOfHash (hash, { episode = null, reason = 'removed' } = {}) {
  loadLedger()
  doAgainOnceRead(() => declineGrabsOfHash(hash, { episode, reason }))
  const declined = declineHash(hash, { episode, reason })
  if (declined) saveLedger()
  return declined
}

/**
 * Clear a decline so the episode becomes fetchable again (explicit user retry).
 * @param {number} anilistId
 * @param {number} episode
 */
export function undeclineGrab (anilistId, episode) {
  loadLedger()
  doAgainOnceRead(() => undeclineGrab(anilistId, episode))
  const key = `${anilistId}:${episode}`
  if (cache.declined[key]) {
    delete cache.declined[key]
    saveLedger()
  }
}

/**
 * @param {number} anilistId
 * @param {number} episode
 */
export function isDeclined (anilistId, episode) {
  loadLedger()
  // Read by its age each time: the app need not restart for a 30-day-old removal to stop counting.
  return declineStands(cache.declined[`${anilistId}:${episode}`])
}

export function getGrabs () {
  loadLedger()
  return Object.values(cache.grabs).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
}
