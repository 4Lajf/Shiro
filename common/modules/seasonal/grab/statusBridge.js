/**
 * Map Shiru torrent store activity → AutoGrab ledger statuses.
 * Torrent modules are imported lazily to avoid boot-time circular deps.
 */
import { SEASONAL } from '@/modules/bridge.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:status')

/** Queued with no matching torrent for this long → treat as failed enqueue. */
const ORPHAN_QUEUED_MS = 20_000

let unsubs = []
let started = false
let syncTimer = null
/** @type {null | { stagingTorrents: any, seedingTorrents: any, completedTorrents: any, loadedTorrent: any }} */
let stores = null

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
 */
function nextStatus (ev, torrent) {
  if (!torrent) return null
  const progress = Number(torrent.progress) || 0
  const incomplete = !!torrent.incomplete
  if (progress >= 0.999 || (!incomplete && progress >= 1)) return 'ready'
  if (progress > 0.01 || incomplete) return 'downloading'
  return 'queued'
}

async function syncOnce () {
  let queue = []
  try {
    queue = await SEASONAL.getQueue()
  } catch (e) {
    debug('getQueue failed', e)
    return
  }
  const active = (queue || []).filter((ev) =>
    ev?.hash && ['queued', 'downloading', 'matched'].includes(ev.status)
  )
  if (!active.length) return

  const torrents = allTorrents()
  const byHash = new Map(torrents.map((t) => [String(t.infoHash || '').toLowerCase(), t]))
  const now = Date.now()

  for (const ev of active) {
    const hash = String(ev.hash || '').toLowerCase()
    const torrent = byHash.get(hash)
    if (torrent) {
      const status = nextStatus(ev, torrent)
      if (!status || status === ev.status) continue
      debug(`${ev.anilistId}:${ev.episode} ${ev.status} → ${status}`)
      const next = { ...ev, status, updatedAt: now }
      await SEASONAL.upsertGrab(next)
      if (status === 'ready') {
        try {
          const { notifyGrabReady } = await import('./notify.js')
          await notifyGrabReady(next)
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

    // Stale "queued" with no torrent in Shiru — stage never landed (or was removed).
    if (ev.status === 'queued') {
      const age = now - Number(ev.updatedAt || 0)
      if (age >= ORPHAN_QUEUED_MS) {
        debug(`orphan queued ${ev.anilistId}:${ev.episode} hash=${hash}`)
        await SEASONAL.upsertGrab({
          ...ev,
          status: 'failed',
          reason: 'enqueue_failed',
          updatedAt: now
        })
      }
    }
  }
}

function scheduleSync () {
  if (syncTimer) return
  syncTimer = setTimeout(() => {
    syncTimer = null
    syncOnce().catch((e) => debug('sync failed', e))
  }, 800)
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
      loadedTorrent: mod.loadedTorrent
    }
    unsubs = [
      stores.stagingTorrents.subscribe(scheduleSync),
      stores.seedingTorrents.subscribe(scheduleSync),
      stores.completedTorrents.subscribe(scheduleSync),
      stores.loadedTorrent.subscribe(scheduleSync)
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
