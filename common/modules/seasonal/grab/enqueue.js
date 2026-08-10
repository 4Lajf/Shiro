/**
 * Enqueue AutoGrab candidates into Shiru's torrent stack (renderer-side).
 * Uses stock `stage()` — never a second WebTorrent client.
 * Torrent modules are imported lazily to avoid boot-time circular deps.
 */
import { cache, caches } from '@/modules/cache.js'
import { settings } from '@/modules/settings.js'
import { SEASONAL } from '@/modules/bridge.js'
import { getSeasonalSettings } from '../settings.js'
import { normalizeTorrentId } from './torrentId.js'
import { extrasParentTitles, extrasKindFromTitles } from './baselineOrSearch.js'
import { installmentAbsoluteRange } from './episodeMapping.js'
import { releaseEpisodeSpan } from './titleNormalize.js'
import { toast } from 'svelte-sonner'
import Debug from 'debug'

const debug = Debug('ui:seasonal:enqueue')

const STAGE_WAIT_MS = 20_000
const STAGE_POLL_MS = 350

async function torrentApi () {
  const [{ stage, stagingTorrents, seedingTorrents, completedTorrents, loadedTorrent }, { getHash }, { TORRENT }] = await Promise.all([
    import('@/modules/torrent.js'),
    import('@/modules/anime/animehash.js'),
    import('@/modules/bridge.js')
  ])
  return { stage, stagingTorrents, seedingTorrents, completedTorrents, loadedTorrent, getHash, TORRENT }
}

/**
 * @param {string} [hash]
 * @param {Awaited<ReturnType<typeof torrentApi>>} api
 */
function findActiveTorrent (hash, api) {
  if (!hash) return null
  const h = String(hash).toLowerCase()
  const pools = [
    api.loadedTorrent.value,
    ...(api.stagingTorrents.value || []),
    ...(api.seedingTorrents.value || []),
    ...(api.completedTorrents.value || [])
  ]
  return pools.find((t) => t?.infoHash && String(t.infoHash).toLowerCase() === h) || null
}

/**
 * Stock onStage writes the hash into GENERAL cache immediately (before activity UI refresh).
 * @param {string} hash
 */
function hashInTorrentCache (hash) {
  const h = String(hash || '').toLowerCase()
  if (!h) return false
  try {
    for (const key of ['stagingTorrents', 'seedingTorrents', 'completedTorrents']) {
      const list = cache.getEntry(caches.GENERAL, key) || []
      if (list.some((x) => String(x).toLowerCase() === h)) return true
    }
  } catch (_) {}
  return false
}

/**
 * True if Shiru already has this media+episode (or matching infoHash) locally / in queue.
 * @param {number} anilistId
 * @param {number} episode
 * @param {string} [infoHash]
 */
export async function isAlreadyLocal (anilistId, episode, infoHash) {
  try {
    const api = await torrentApi()
    if (infoHash && (findActiveTorrent(infoHash, api) || hashInTorrentCache(infoHash))) return true
    return !!api.getHash(anilistId, { episode, client: true, batchGuess: true }, false, true)
  } catch (e) {
    debug('isAlreadyLocal failed', e)
    return false
  }
}

/** Re-exported so existing importers of this module are unaffected by the split. */
export { normalizeTorrentId }

/**
 * Fetch .torrent bytes in the main renderer (has working net).
 * WebTorrent's background window often fails nyaa HTTP fetch, so stage never lands.
 * @param {string} torrentID
 * @returns {Promise<{ payload: string | Uint8Array, kind: string, bytes?: number, error?: string }>}
 */
async function resolveStagePayload (torrentID) {
  const id = String(torrentID || '')
  if (!id) return { payload: '', kind: 'empty', error: 'empty_id' }
  if (!/^https?:\/\//i.test(id) || !(/\.torrent(\?|#|$)/i.test(id) || /\/download\/\d+/i.test(id))) {
    return { payload: id, kind: id.startsWith('magnet:') ? 'magnet' : 'passthrough' }
  }
  try {
    const res = await fetch(id, { redirect: 'follow' })
    if (!res.ok) {
      return { payload: id, kind: 'http_fallback', error: `HTTP ${res.status}`, bytes: 0 }
    }
    const buf = new Uint8Array(await res.arrayBuffer())
    if (buf.byteLength < 16) {
      return { payload: id, kind: 'http_fallback', error: 'torrent_too_small', bytes: buf.byteLength }
    }
    return { payload: buf, kind: 'torrent_bytes', bytes: buf.byteLength }
  } catch (e) {
    return { payload: id, kind: 'http_fallback', error: e?.message || String(e) }
  }
}

/**
 * @param {string} hash
 * @param {Awaited<ReturnType<typeof torrentApi>>} api
 * @param {number} [timeoutMs]
 */
async function waitUntilStaged (hash, api, timeoutMs = STAGE_WAIT_MS) {
  const h = String(hash || '').toLowerCase()
  if (!h) return false
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (findActiveTorrent(h, api) || hashInTorrentCache(h)) return true
    await new Promise((r) => setTimeout(r, STAGE_POLL_MS))
  }
  return !!(findActiveTorrent(h, api) || hashInTorrentCache(h))
}

/**
 * Stage a candidate into Shiru torrents (or SABnzbd/NZBGet for NZB) and claim ledger on success.
 * @param {{ item: import('./types.js').NyaaItem, target: import('./types.js').GrabTarget, event?: import('./types.js').GrabEvent }} opts
 */
export async function enqueueCandidate ({ item, target, event } = {}) {
  if (!item || !target?.anilistId) {
    const detail = {
      cause: 'missing_candidate',
      message: 'Enqueue called without a Nyaa item or AniList target.'
    }
    return { ok: false, reason: /** @type {const} */ ('enqueue_failed'), detail }
  }

  if (item.kind === 'nzb') {
    return enqueueNzbCandidate({ item, target, event })
  }

  const hash = String(item.infoHash || '').toLowerCase() || null
  const trackers = settings.value?.trackers || []
  const torrentID = normalizeTorrentId(item, trackers)

  if (!torrentID) {
    const detail = {
      cause: 'missing_torrent_id',
      message: 'No magnet or torrent link on the Nyaa item (missing infoHash and link).',
      hash: hash || undefined
    }
    await SEASONAL.upsertGrab({
      ...(event || {}),
      anilistId: target.anilistId,
      episode: target.nextEpisode,
      status: 'failed',
      reason: 'enqueue_failed',
      detail,
      displayTitle: target.displayTitle,
      cover: target.cover,
      updatedAt: Date.now()
    })
    return { ok: false, reason: 'enqueue_failed', detail }
  }

  if (await isAlreadyLocal(target.anilistId, target.nextEpisode, hash)) {
    const ready = {
      anilistId: target.anilistId,
      episode: target.nextEpisode,
      status: /** @type {const} */ ('ready'),
      reason: /** @type {const} */ ('already_local'),
      group: event?.group,
      hash: hash || undefined,
      title: item.title,
      link: torrentID,
      displayTitle: target.displayTitle,
      cover: target.cover,
      updatedAt: Date.now()
    }
    await SEASONAL.upsertGrab(ready)
    await SEASONAL.markSeen({ infoHash: hash, guid: item.guid })
    debug(`already local ${target.anilistId}:${target.nextEpisode}`)
    try {
      const { notifyGrabReady } = await import('./notify.js')
      await notifyGrabReady(ready, { force: true })
    } catch (_) {}
    return { ok: true, alreadyLocal: true, event: ready }
  }

  if (!settings.value.torrentPersist) {
    settings.value = { ...settings.value, torrentPersist: true }
    debug('enabled torrentPersist for AutoGrab enqueue')
  }

  let media = cache.getMedia(target.anilistId)
  if (!media?.id) {
    try {
      media = await cache.requestMedia(target.anilistId)
    } catch (e) {
      debug('requestMedia failed', e)
    }
  }
  if (!media?.id) {
    media = { id: target.anilistId, title: { userPreferred: target.displayTitle }, coverImage: { large: target.cover } }
  }

  try {
    const api = await torrentApi()
    const TORRENT = api.TORRENT
    // WebTorrent MessagePort must be up — otherwise stage() silently queues forever.
    let portReady = false
    try {
      if (typeof TORRENT.whenPortReady === 'function') {
        await TORRENT.whenPortReady(10_000)
        portReady = true
      } else if (typeof TORRENT.isPortReady === 'function') {
        portReady = !!TORRENT.isPortReady()
      } else {
        portReady = true
      }
    } catch (_) {
      portReady = false
    }
    if (!portReady) {
      const detail = {
        cause: 'webtorrent_unavailable',
        message: 'WebTorrent background window is not connected. Torrents cannot be staged until it loads (often a dev-server race). Restart the app after webpack is ready.',
        hash: hash || undefined
      }
      await SEASONAL.upsertGrab({
        anilistId: target.anilistId,
        episode: target.nextEpisode,
        status: 'failed',
        reason: 'enqueue_failed',
        detail,
        hash: hash || undefined,
        title: item.title,
        link: torrentID,
        displayTitle: target.displayTitle,
        cover: target.cover,
        updatedAt: Date.now()
      })
      toast.error('AutoGrab enqueue failed', { description: detail.message })
      return { ok: false, reason: 'enqueue_failed', detail }
    }

    const resolved = await resolveStagePayload(torrentID)
    const stageId = resolved.payload
    const seasonalPath = String(getSeasonalSettings().downloadPath || '').trim()
    const downloadPath = seasonalPath || undefined
    // Both numberings: a season pack may name the file by its seasonal episode, a
    // franchise pack by its absolute one. Either file is the episode we want.
    //
    // A complete run of a multi-episode film "Part" is neither. Its files carry the run's
    // numbering, so Fafner THE BEYOND Part 4 episode 1 is file 10 of `01 ~ 12`, while
    // `nextEpisode` is 1 and `absoluteEpisode` is the installment index 4 — asking for
    // either hands back a file from Part 1 or Part 2. When the pack corroborates the
    // partition, this episode's place in the run replaces both.
    const packRange = installmentAbsoluteRange({
      installment: target.absoluteEpisode,
      episodesPerInstallment: target.episodes ?? target.latestAired,
      span: releaseEpisodeSpan(item.title || ''),
      format: target.format
    })
    const inRun = packRange ? packRange.lo + Math.max(0, Number(target.nextEpisode) - 1) : null
    const wantedEpisodes = inRun != null && inRun <= packRange.hi
      ? [inRun]
      : [target.nextEpisode, target.absoluteEpisode, target.tvSlotEpisode]
        .map(Number)
        .filter((n) => Number.isFinite(n) && n > 0)
    // OVA/Special AniList entries resolve from parent-series packs ("S1 + OVAs").
    // Tell the client to prefer S00 / OVA files over S01E01 of the same number.
    // extrasKind narrows further (mini → Specials/S00, not the franchise OVA).
    const fmt = String(target.format || media?.format || '').toUpperCase()
    const extrasKind = extrasKindFromTitles(target.titles || [])
    const extrasTarget =
      extrasParentTitles(target.titles || []).length > 0 ||
      fmt === 'OVA' ||
      fmt === 'SPECIAL'
    await api.stage(
      stageId,
      { media, episode: target.nextEpisode },
      hash || undefined,
      downloadPath,
      wantedEpisodes,
      extrasTarget ? { extrasTarget: true, extrasKind } : undefined
    )

    if (hash) {
      const landed = await waitUntilStaged(hash, api, STAGE_WAIT_MS)
      if (!landed) {
        const detail = {
          cause: 'stage_timeout',
          message: `Torrent client did not list hash within ${STAGE_WAIT_MS / 1000}s after stage(). WebTorrent may be down, or the torrent never resolved.`,
          hash,
          magnetPreview: String(torrentID).slice(0, 140),
          waitedMs: STAGE_WAIT_MS,
          stageKind: resolved.kind
        }
        await SEASONAL.upsertGrab({
          anilistId: target.anilistId,
          episode: target.nextEpisode,
          status: 'failed',
          reason: 'enqueue_failed',
          detail,
          hash,
          title: item.title,
          link: torrentID,
          displayTitle: target.displayTitle,
          cover: target.cover,
          updatedAt: Date.now()
        })
        toast.error('AutoGrab enqueue failed', { description: detail.message })
        return { ok: false, reason: 'enqueue_failed', detail }
      }
    }

    const queued = {
      anilistId: target.anilistId,
      episode: target.nextEpisode,
      status: /** @type {const} */ ('queued'),
      group: event?.group,
      hash: hash || undefined,
      title: item.title,
      link: torrentID,
      displayTitle: target.displayTitle,
      cover: target.cover,
      updatedAt: Date.now()
    }
    await SEASONAL.upsertGrab(queued)
    debug(`queued ${target.displayTitle} ep${target.nextEpisode}`)
    return { ok: true, event: queued }
  } catch (e) {
    const detail = {
      cause: 'stage_exception',
      message: e?.message || String(e),
      error: e?.stack || e?.message || String(e),
      hash: hash || undefined,
      magnetPreview: torrentID?.slice?.(0, 140)
    }
    debug('stage failed', detail)
    await SEASONAL.upsertGrab({
      anilistId: target.anilistId,
      episode: target.nextEpisode,
      status: 'failed',
      reason: 'enqueue_failed',
      detail,
      hash: hash || undefined,
      title: item.title,
      link: torrentID,
      displayTitle: target.displayTitle,
      cover: target.cover,
      updatedAt: Date.now()
    })
    toast.error('AutoGrab enqueue failed', { description: detail.message })
    return { ok: false, reason: 'enqueue_failed', detail, error: detail.message }
  }
}

/**
 * Hand NZB to SABnzbd / NZBGet.
 * @param {{ item: import('./types.js').NyaaItem, target: import('./types.js').GrabTarget, event?: import('./types.js').GrabEvent }} opts
 */
async function enqueueNzbCandidate ({ item, target, event }) {
  const usenet = getSeasonalSettings().usenet || {}
  if (!usenet.enabled) {
    const detail = {
      cause: 'usenet_disabled',
      message: 'NZB pick won but Usenet archives are disabled in Seasonal settings.'
    }
    await SEASONAL.upsertGrab({
      ...(event || {}),
      anilistId: target.anilistId,
      episode: target.nextEpisode,
      status: 'failed',
      reason: 'enqueue_failed',
      detail,
      displayTitle: target.displayTitle,
      cover: target.cover,
      updatedAt: Date.now()
    })
    return { ok: false, reason: 'enqueue_failed', detail }
  }

  const nzbUrl = item.nzbUrl || item.link
  const res = await SEASONAL.enqueueNzb({
    client: usenet.client || 'sabnzbd',
    url: usenet.clientUrl,
    apiKey: usenet.clientApiKey,
    username: usenet.clientUsername,
    password: usenet.clientApiKey,
    category: usenet.category,
    nzbUrl,
    apikey: usenet.amenzbApiKey,
    name: item.title || target.displayTitle
  })

  if (!res?.ok) {
    const detail = {
      cause: 'nzb_client_error',
      message: res?.error || 'Download client rejected NZB'
    }
    await SEASONAL.upsertGrab({
      ...(event || {}),
      anilistId: target.anilistId,
      episode: target.nextEpisode,
      status: 'failed',
      reason: 'enqueue_failed',
      detail,
      title: item.title,
      link: nzbUrl,
      displayTitle: target.displayTitle,
      cover: target.cover,
      updatedAt: Date.now()
    })
    toast.error('Usenet enqueue failed', { description: detail.message })
    return { ok: false, reason: 'enqueue_failed', detail }
  }

  const queued = {
    ...(event || {}),
    anilistId: target.anilistId,
    episode: target.nextEpisode,
    status: /** @type {const} */ ('queued_nzb'),
    group: event?.group,
    hash: item.infoHash || undefined,
    title: item.title,
    link: nzbUrl,
    displayTitle: target.displayTitle,
    cover: target.cover,
    updatedAt: Date.now(),
    detail: { message: `NZB queued in ${usenet.client || 'sabnzbd'}`, cause: 'nzb_queued' }
  }
  await SEASONAL.upsertGrab(queued)
  if (item.infoHash) {
    try { await SEASONAL.markSeen({ infoHash: item.infoHash, title: item.title }) } catch (_) {}
  }
  debug(`queued_nzb ${target.displayTitle} ep${target.nextEpisode}`)
  return { ok: true, queuedNzb: true, event: queued }
}

