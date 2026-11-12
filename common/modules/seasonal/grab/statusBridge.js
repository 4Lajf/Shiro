/**
 * Map Shiru torrent store activity → AutoGrab ledger statuses.
 * Torrent modules are imported lazily to avoid boot-time circular deps.
 */
import { SEASONAL } from '@/modules/bridgeShiru.js'
import Debug from 'debug'

import { createStallClock, deadSwarmVerdict } from './hashRematch.js'

const debug = Debug('ui:seasonal:status')

/** Queued with no matching torrent for this long: dismissed as an enqueue that never landed. */
const ORPHAN_QUEUED_MS = 12_000
/**
 * A "queued" record that names no release (the app closed between the record's two writes) is dropped at this age, so the
 * next check looks for the episode again. Nothing in the lists can answer for it, and it stood for good (owner 2026-11-11:
 * nothing final in silence). Longer than fetching a release's file and handing it to the engine takes.
 */
export const QUEUED_NO_RELEASE_MS = 5 * 60_000

let started = false
let syncTimer = null
let syncInFlight = false
let syncPending = false
/** The last sync saw a row whose state depends on time (queued, downloading, matched): the quiet tick then runs every 5 s. */
let timeSensitive = true
let lastSyncAt = 0
/** With nothing in flight the quiet tick only re-checks ready rows (files deleted outside the app) this often. */
const IDLE_SYNC_MS = 60_000
/** @type {null | { stagingTorrents: any, seedingTorrents: any, completedTorrents: any, loadedTorrent: any, loadingSession: any, network: any }} */
let stores = null
/** Called with `{ anilistId, episode }` when a download is given up for moving nothing, so the next release is asked for at once. */
let onGaveUp = null
/** Stops a given-up download where it is (its files stay, the viewer can resume it): set at start from torrent.js. */
let pauseStuck = null
/** When each torrent being downloaded last received bytes, as seen while the app runs (hashRematch.js). */
const stallClock = createStallClock()

function sessionReady () {
  // Avoid false "torrent_removed" while WebTorrent restores / reconnects (stores are empty).
  return !!stores && stores.loadingSession?.value === false
}

/** The downloads whose folder cannot be reached at this start (torrent.js `awayTorrents`), as read with the lists of the look that runs. */
let awayNow = new Set()
/** Whether the engine said this download's folder cannot be reached at this start. @param {string} hash */
function isAway (hash) {
  return !!hash && awayNow.has(String(hash).toLowerCase())
}

function allTorrents () {
  if (!stores) return []
  const list = []
  if (stores.loadedTorrent.value?.infoHash) list.push(stores.loadedTorrent.value)
  for (const t of stores.stagingTorrents.value || []) list.push(t)
  for (const t of stores.seedingTorrents.value || []) list.push(t)
  for (const t of stores.completedTorrents.value || []) list.push(t)
  return list
}

/**
 * @param {import('./types.js').GrabEvent} ev
 * @param {any} torrent
 * @returns {Promise<{ status: string, reason?: string | null, detail?: any } | null>}
 */
async function nextState (ev, torrent) {
  if (!torrent) return null
  const hasExactDelivery = async () => {
    try {
      const { isAlreadyLocal } = await import('./enqueue.js')
      return await isAlreadyLocal(ev.anilistId, ev.episode, ev.hash)
    } catch (e) {
      debug('exact delivery lookup failed', e)
      return false
    }
  }
  if (await hasExactDelivery()) return { status: 'ready', reason: null }
  if (torrent.selectionVetoed || (torrent.selectionVetoedTargets || []).some((target) =>
    Number(target.targetMediaId) === Number(ev.anilistId) && Number(target.targetEpisode) === Number(ev.episode))) {
    return {
      status: 'failed',
      reason: 'delivery_unverified',
      detail: { cause: 'file_selection_vetoed' }
    }
  }
  const progress = Number(torrent.progress) || 0
  // A rounded 99.9% UI progress value is not torrent completion. Only the torrent's own
  // done signal or a full progress value with no incomplete flag may produce an unverified
  // completion failure.
  const done = torrent.done === true || (progress >= 1 && torrent.incomplete !== true)
  if (done) {
    // File-done mapping and activity updates cross separate MessagePort messages.  A short
    // retry prevents their ordinary ordering race from turning a newly proven child into a
    // permanent false failure; failed delivery rows stay eligible for later reconciliation.
    await new Promise((resolve) => setTimeout(resolve, 250))
    if (await hasExactDelivery()) return { status: 'ready', reason: null }
    return {
      status: 'failed',
      reason: 'delivery_unverified',
      detail: { cause: 'delivery_unverified' }
    }
  }

  const incomplete = !done && (!!torrent.incomplete || progress < 1)
  // Soft-paused downloads stay in completedTorrents with paused:true
  if (torrent.paused && incomplete) {
    return { status: 'downloading', reason: 'paused' }
  }
  if (progress > 0.01 || torrent.incomplete) {
    return { status: 'downloading', reason: null }
  }
  return { status: 'queued', reason: null }
}

/**
 * @param {import('./types.js').GrabEvent} ev
 * @param {{ status: string, reason?: string | null, detail?: any }} next
 */
function needsUpdate (ev, next) {
  if (ev.status !== next.status) return true
  const prevReason = ev.reason || null
  const nextReason = next.reason || null
  if (prevReason !== nextReason) return true
  return String(ev.detail?.cause || '') !== String(next.detail?.cause || '')
}

async function dismissGone (ev, why = 'torrent gone') {
  debug(`${why} dismiss ${ev.anilistId}:${ev.episode} hash=${ev.hash || '-'}`)
  await SEASONAL.dismissGrab({ anilistId: ev.anilistId, episode: ev.episode })
}

/**
 * Drop "ready" ledger rows when the torrent and local files are both gone
 * (keeps catch-up / Incoming from showing ghost ready eps).
 * @param {import('./types.js').GrabEvent[]} queue
 * @param {Map<string, any>} byHash
 */
async function cleanupReadyOrphans (queue, byHash) {
  if (!sessionReady()) return
  const readyEvents = (queue || []).filter((ev) => ev?.status === 'ready' && ev.anilistId != null && ev.episode != null)
  if (!readyEvents.length) return

  const { isAlreadyLocal } = await import('./enqueue.js')
  let dismissed = 0
  for (const ev of readyEvents) {
    const hash = String(ev.hash || '').toLowerCase()
    let local = false
    try {
      local = await isAlreadyLocal(ev.anilistId, ev.episode, hash || undefined)
    } catch (e) {
      debug('isAlreadyLocal failed', e)
      continue
    }
    if (local) continue
    // Its folder cannot be reached at this start: the download is not gone, and the episode is not fetched a second time.
    if (isAway(hash)) continue
    if (hash && byHash.has(hash)) {
      // The swarm is still present, but its root hash is not proof for this target.  Downgrade
      // stale/legacy ready rows instead of preserving an attractive but false completion.
      await SEASONAL.upsertGrab({
        ...ev,
        status: 'failed',
        reason: 'delivery_unverified',
        detail: { cause: 'delivery_unverified' },
        updatedAt: Date.now()
      })
      continue
    }
    await dismissGone(ev, 'ready orphan')
    dismissed++
  }
  if (dismissed) {
    try {
      const { scheduleLocalDiskScan } = await import('./localDisk.js')
      scheduleLocalDiskScan()
    } catch (_) {}
  }
}

async function syncOnce () {
  // During restore/reconnect the stores are deliberately empty. Do not transition a ledger
  // row based on a half-restored worker or a stale volatile proof witness.
  if (!sessionReady()) {
    // Torrents coming back after a restore start their stuck-download clock again.
    stallClock.clear()
    return
  }
  let queue = []
  try {
    queue = await SEASONAL.getQueue()
  } catch (e) {
    debug('getQueue failed', e)
    return
  }

  const torrents = allTorrents()
  // Read with the lists, in one go: a look never judges a download by old lists and a newer "away" set.
  awayNow = new Set(stores.awayTorrents?.value || [])
  const byHash = new Map(torrents.map((t) => [String(t.infoHash || '').toLowerCase(), t]))
  const now = Date.now()
  const ready = sessionReady()
  // Only what the engine is downloading can be stuck: the staging list. A paused download sits in the completed list, a playing
  // one is the loaded torrent, and one queued behind higher-priority downloads (`priorityPaused`) is waiting, not stuck. With the
  // computer offline nothing can arrive for any release, so nothing is judged and every wait starts again once it is back.
  const offline = stores.network?.value === 'offline'
  const staged = new Map((stores.stagingTorrents.value || []).map((t) => [String(t.infoHash || '').toLowerCase(), t]))
  // `waiting`: held back while an episode is being watched ("Streamed Download" gives the watched file the whole connection).
  for (const [hash, t] of staged) stallClock.note(hash, t, now, { held: offline || !!t.priorityPaused || !!t.waiting })
  stallClock.keepOnly(new Set(staged.keys()))

  const active = (queue || []).filter((ev) =>
    ev?.hash && (
      ['queued', 'downloading', 'matched'].includes(ev.status) ||
      (ev.status === 'failed' && ev.reason === 'delivery_unverified')
    )
  )
  lastSyncAt = now
  timeSensitive = active.some((ev) => ev.status !== 'failed')

  for (const ev of active) {
    const hash = String(ev.hash || '').toLowerCase()
    const torrent = byHash.get(hash)
    if (torrent) {
      let next = await nextState(ev, torrent)
      if (!next) continue
      // The mapping bridge can revoke a proof while this run awaited a status lookup. Read it
      // once more immediately before any ready upsert, then let the serialized scheduler
      // reconcile the newer state instead of allowing an old snapshot to win the race.
      if (next.status === 'ready') {
        next = await nextState(ev, torrent)
        if (!next || !sessionReady()) return
      }
      // A download that has received nothing for five minutes, whether it never started or stopped part-way, is given up so
      // the next release gets a turn; the alternative is an episode that sits behind a torrent nobody is sending.
      if (!offline && next.status !== 'ready' && next.status !== 'failed' && next.reason !== 'paused' && staged.has(hash) && !staged.get(hash).priorityPaused && !staged.get(hash).waiting) {
        const { dead, exhausted } = deadSwarmVerdict(ev, { now, idleSince: stallClock.idleSince(hash) })
        if (dead) {
          const deadRetries = (Number(ev.deadRetries) || 0) + 1
          debug(`${ev.anilistId}:${ev.episode} no bytes for 5 min (try ${deadRetries}) → ${exhausted ? 'skipped' : 'failed'}`)
          await SEASONAL.upsertGrab({
            ...ev,
            // `skipped` stops the cycle; `failed` leaves the episode retriable with a
            // different release. Either way the dead hash stays burned in the ledger.
            status: exhausted ? 'skipped' : 'failed',
            reason: 'dead_swarm',
            deadRetries,
            updatedAt: now
          })
          // Left running, it could wake up later and download the episode a second time beside the next release.
          try { await pauseStuck?.(hash) } catch (e) { debug('pausing a stuck download failed', e) }
          if (!exhausted) Promise.resolve().then(() => onGaveUp?.({ anilistId: ev.anilistId, episode: ev.episode })).catch((e) => debug('retry after a stuck download failed', e))
          continue
        }
      }
      if (!needsUpdate(ev, next)) continue
      debug(`${ev.anilistId}:${ev.episode} ${ev.status}/${ev.reason || '-'} → ${next.status}/${next.reason || '-'}`)
      /** @type {import('./types.js').GrabEvent} */
      const updated = {
        ...ev,
        status: next.status,
        updatedAt: now,
        reason: next.reason || null,
        ...(next.reason == null ? { detail: undefined } : (next.detail ? { detail: next.detail } : {})),
        // A download that arrived: earlier stuck picks of this episode no longer count against a later one.
        ...(next.status === 'ready' && ev.deadRetries ? { deadRetries: 0 } : {})
      }
      await SEASONAL.upsertGrab(updated)
      if (next.status === 'ready') {
        try {
          const { notifyGrabReady } = await import('./notify.js')
          await notifyGrabReady(updated)
        } catch (e) {
          debug('notify failed', e)
        }
        try {
          const { scheduleLocalDiskScan } = await import('./localDisk.js')
          scheduleLocalDiskScan()
        } catch (_) {}
      }
      continue
    }

    // Stores empty during restore/crash — never treat as deleted yet.
    if (!ready) continue
    // Its folder cannot be reached at this start (a drive not plugged in): not deleted, so nothing is fetched again.
    if (isAway(hash)) continue

    const age = now - Number(ev.updatedAt || 0)

    // Active download / match disappeared → deleted; clear badge, no fail state.
    if (ev.status === 'downloading' || ev.status === 'matched') {
      await dismissGone(ev, 'active removed')
      continue
    }

    // Queued never landed, or was removed before first byte.
    if (ev.status === 'queued' && age >= ORPHAN_QUEUED_MS) {
      await dismissGone(ev, 'queued orphan')
    }
  }

  for (const ev of queue || []) {
    if (ev?.status === 'queued' && !ev.hash && now - Number(ev.updatedAt || 0) >= QUEUED_NO_RELEASE_MS) await dismissGone(ev, 'queued without a release')
  }

  await cleanupReadyOrphans(queue, byHash)
}

function scheduleSync () {
  if (syncInFlight) {
    syncPending = true
    return
  }
  if (syncTimer) return
  syncTimer = setTimeout(() => {
    syncTimer = null
    runScheduledSync().catch((e) => debug('sync failed', e))
  }, 400)
}

async function runScheduledSync () {
  if (syncInFlight) {
    syncPending = true
    return
  }
  syncInFlight = true
  try {
    do {
      syncPending = false
      await syncOnce()
    } while (syncPending)
  } finally {
    syncInFlight = false
    if (syncPending) scheduleSync()
  }
}

/** Request a serialized status reconciliation after an exact-file proof changes. */
export function requestStatusBridgeSync () {
  scheduleSync()
}

/**
 * Start watching torrent stores. Idempotent.
 * @param {{ onGaveUp?: (t: { anilistId: number, episode: number }) => any }} [o] `onGaveUp`: asked to look at an episode again
 *   when its download is given up for moving nothing
 */
export async function startStatusBridge ({ onGaveUp: gaveUp = null } = {}) {
  if (started) return
  started = true
  onGaveUp = gaveUp
  try {
    const [mod, net] = await Promise.all([import('@/modules/torrent.js'), import('@/modules/networking.js')])
    pauseStuck = mod.pause
    stores = {
      network: net.status,
      stagingTorrents: mod.stagingTorrents,
      seedingTorrents: mod.seedingTorrents,
      completedTorrents: mod.completedTorrents,
      loadedTorrent: mod.loadedTorrent,
      loadingSession: mod.loadingSession,
      awayTorrents: mod.awayTorrents
    }
    stores.stagingTorrents.subscribe(scheduleSync)
    stores.seedingTorrents.subscribe(scheduleSync)
    stores.completedTorrents.subscribe(scheduleSync)
    stores.loadedTorrent.subscribe(scheduleSync)
    stores.loadingSession.subscribe(scheduleSync)
    scheduleSync()
    // Periodic orphan / dead-swarm sweep even if torrent stores are quiet: every 5 s while a grab is in flight, else once a minute
    // (every sync is a queue IPC plus a file lookup per ready row; the stores already wake it on every torrent change).
    const orphanTick = setInterval(() => {
      if (timeSensitive || Date.now() - lastSyncAt >= IDLE_SYNC_MS) scheduleSync()
    }, 5_000)
    orphanTick.unref?.()
  } catch (e) {
    started = false
    debug('status bridge failed to start', e)
  }
}
