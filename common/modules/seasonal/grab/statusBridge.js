/**
 * Map Shiru torrent store activity → AutoGrab ledger statuses.
 * Torrent modules are imported lazily to avoid boot-time circular deps.
 */
import { SEASONAL } from '@/modules/bridge.js'
import Debug from 'debug'

import { deadSwarmVerdict } from './hashRematch.js'

const debug = Debug('ui:seasonal:status')

/** Queued with no matching torrent for this long → treat as failed enqueue. */
const ORPHAN_QUEUED_MS = 12_000

let unsubs = []
let started = false
let syncTimer = null
/** @type {null | { stagingTorrents: any, seedingTorrents: any, completedTorrents: any, loadedTorrent: any, loadingSession: any }} */
let stores = null

function sessionReady () {
  // Avoid false "torrent_removed" while WebTorrent restores / reconnects (stores are empty).
  return !!stores && stores.loadingSession?.value === false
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
 * @returns {{ status: string, reason?: string | null } | null}
 */
function nextState (ev, torrent) {
  if (!torrent) return null
  const progress = Number(torrent.progress) || 0
  const done = progress >= 0.999 || (!torrent.incomplete && progress >= 1)
  if (done) return { status: 'ready', reason: null }

  const incomplete = !!torrent.incomplete || progress < 0.999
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
 * @param {{ status: string, reason?: string | null }} next
 */
function needsUpdate (ev, next) {
  if (ev.status !== next.status) return true
  const prevReason = ev.reason || null
  const nextReason = next.reason || null
  // Only track pause reason flips here — don't clobber filter skip reasons on matched→queued
  if (nextReason === 'paused' || prevReason === 'paused') return prevReason !== nextReason
  return false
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
    if (hash && byHash.has(hash)) continue
    let local = false
    try {
      local = await isAlreadyLocal(ev.anilistId, ev.episode, hash || undefined)
    } catch (e) {
      debug('isAlreadyLocal failed', e)
      continue
    }
    if (local) continue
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
  let queue = []
  try {
    queue = await SEASONAL.getQueue()
  } catch (e) {
    debug('getQueue failed', e)
    return
  }

  const torrents = allTorrents()
  const byHash = new Map(torrents.map((t) => [String(t.infoHash || '').toLowerCase(), t]))
  const now = Date.now()
  const ready = sessionReady()

  const active = (queue || []).filter((ev) =>
    ev?.hash && ['queued', 'downloading', 'matched'].includes(ev.status)
  )

  for (const ev of active) {
    const hash = String(ev.hash || '').toLowerCase()
    const torrent = byHash.get(hash)
    if (torrent) {
      // A staged grab that joined a swarm and still moved nothing is abandoned so the
      // next ranked candidate gets a turn — the alternative is an episode that sits
      // queued forever behind a torrent nobody is seeding.
      const { dead, exhausted } = deadSwarmVerdict(torrent, ev, { now })
      if (dead) {
        const deadRetries = (Number(ev.deadRetries) || 0) + 1
        debug(`${ev.anilistId}:${ev.episode} dead swarm (try ${deadRetries}) → ${exhausted ? 'skipped' : 'failed'}`)
        await SEASONAL.upsertGrab({
          ...ev,
          // `skipped` stops the cycle; `failed` leaves the episode retriable with a
          // different release. Either way the dead hash stays burned in the ledger.
          status: exhausted ? 'skipped' : 'failed',
          reason: 'dead_swarm',
          deadRetries,
          updatedAt: now
        })
        continue
      }
      const next = nextState(ev, torrent)
      if (!next || !needsUpdate(ev, next)) continue
      debug(`${ev.anilistId}:${ev.episode} ${ev.status}/${ev.reason || '-'} → ${next.status}/${next.reason || '-'}`)
      /** @type {import('./types.js').GrabEvent} */
      const updated = {
        ...ev,
        status: next.status,
        updatedAt: now,
        reason: next.reason === 'paused' ? 'paused' : null
      }
      // Preserve non-pause reasons when status flips without a pause transition
      if (updated.reason == null && ev.reason && ev.reason !== 'paused') {
        updated.reason = ev.reason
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

  await cleanupReadyOrphans(queue, byHash)
}

function scheduleSync () {
  if (syncTimer) return
  syncTimer = setTimeout(() => {
    syncTimer = null
    syncOnce().catch((e) => debug('sync failed', e))
  }, 400)
}

/**
 * Start watching torrent stores. Idempotent.
 */
export async function startStatusBridge () {
  if (started) return
  started = true
  try {
    const mod = await import('@/modules/torrent.js')
    stores = {
      stagingTorrents: mod.stagingTorrents,
      seedingTorrents: mod.seedingTorrents,
      completedTorrents: mod.completedTorrents,
      loadedTorrent: mod.loadedTorrent,
      loadingSession: mod.loadingSession
    }
    unsubs = [
      stores.stagingTorrents.subscribe(scheduleSync),
      stores.seedingTorrents.subscribe(scheduleSync),
      stores.completedTorrents.subscribe(scheduleSync),
      stores.loadedTorrent.subscribe(scheduleSync),
      stores.loadingSession.subscribe(scheduleSync)
    ]
    scheduleSync()
    // Periodic orphan sweep even if torrent stores are quiet
    const orphanTick = setInterval(scheduleSync, 5_000)
    orphanTick.unref?.()
    unsubs.push(() => clearInterval(orphanTick))
  } catch (e) {
    started = false
    debug('status bridge failed to start', e)
  }
}

export function stopStatusBridge () {
  for (const u of unsubs) {
    try { u() } catch (_) {}
  }
  unsubs = []
  stores = null
  if (syncTimer) clearTimeout(syncTimer)
  syncTimer = null
  started = false
}
