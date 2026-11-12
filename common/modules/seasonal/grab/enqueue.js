/**
 * Enqueue AutoGrab candidates into Shiru's torrent stack (renderer-side).
 * Uses stock `stage()` — never a second WebTorrent client.
 * Torrent modules are imported lazily to avoid boot-time circular deps.
 */
import { cache, caches } from '@/modules/cache.js'
import { settings } from '@/modules/settings.js'
import { SEASONAL } from '@/modules/bridgeShiru.js'
import { getSeasonalSettings } from '../settings.js'
import { directTorrentMetadataUrls, normalizeTorrentId, selectedTorrentV1InfoHash } from './torrentId.js'
import { servedTorrentMetadataUrl } from './servedTorrentUrl.js'
import { resolveVerifiedTorrentStagePayload } from './torrentPayload.js'
import { servedFileIndexHints } from '../../torrentDelivery.js'
import { nzbFetchAuth } from './usenetIndexers.js'
import { nzbDownloadUrl, servedNzbSelection } from './nzbDelivery.js'
import { nzbJobOf, postOf } from './nzbJobRetry.js'
import { usenetAppSignIn } from './usenetAppSignIn.js'
import { USENET_DAY_LIMIT } from '@/modules/plainWords.js'
import { releaseIndexClient } from './releaseIndexClient.js'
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
 * Whether a download the app starts by itself has to wait for the viewer's answer to "where should downloads go?" (owner
 * 2026-11-10: "the user should be asked about the download directory"; downloadFolder.js). Asked before anything is fetched.
 * The question itself is raised from here too (never over the player). On an install that already holds a download, or has
 * an AutoGrab record of one, nothing waits: it is asked, and goes on downloading where it does.
 * @param {Awaited<ReturnType<typeof torrentApi>>} api
 * @returns {Promise<'go' | 'go-and-ask' | 'wait'>} downloadFolder.js `automaticDownloadMay`
 */
async function folderAnswerFor (api) {
  const { automaticDownloadMay, askForAutomaticDownload } = await import('@/modules/downloadFolder.js')
  const inLists = !!(api.loadedTorrent.value?.infoHash || api.stagingTorrents.value?.length || api.seedingTorrents.value?.length || api.completedTorrents.value?.length)
  let recorded = false
  if (!inLists) {
    try { recorded = (await SEASONAL.getQueue?.() || []).some((row) => row?.hash && ['downloading', 'ready'].includes(row.status)) } catch { recorded = false }
  }
  const may = automaticDownloadMay({ ownFolder: getSeasonalSettings().downloadPath, holdsDownloads: inLists || recorded })
  if (may !== 'go') askForAutomaticDownload()
  return may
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
 * True only if Shiru has a strict child-file proof for this exact media+episode.
 *
 * An info hash is a swarm identity, not a file identity: parent packs are routinely shared
 * by several episodes and extras. Treating an active same-hash torrent as already-local
 * skipped staging the second target and made the UI claim success for a file never selected.
 * @param {number} anilistId
 * @param {number} episode
 * @param {string} [expectedHash] Restrict a ledger transition to one swarm when known.
 */
export async function isAlreadyLocal (anilistId, episode, expectedHash) {
  try {
    const api = await torrentApi()
    const found = api.getHash(anilistId, {
      episode,
      client: true,
      fileOnly: true,
      seasonalRuntimeVerifiedOnly: true
    }, false, true, true)
    const hashes = Array.isArray(found) ? found : []
    const expected = String(expectedHash || '').trim().toLowerCase()
    return expected
      ? hashes.some((hash) => String(hash || '').trim().toLowerCase() === expected)
      : hashes.length > 0
  } catch (e) {
    debug('isAlreadyLocal failed', e)
    return false
  }
}

/**
 * Write the episode's record. A second download started beside a silent one (`target.beside`, besideRace.js) leaves the record
 * to its caller: the episode's own download, status and reason stay as they are.
 * @param {any} target @param {Record<string, any>} row
 */
const record = (target, row) => (target?.beside ? Promise.resolve() : SEASONAL.upsertGrab(row))

/**
 * A hand-off that failed: its cause goes on the episode's row (`detail.cause`, which reasons.js words for the poster's mark) and
 * back to the caller. The technical particulars are logged by the caller, not stored: nothing reads them from a row. The one
 * exception is `error`, a single short line of why, kept for whoever looks at the row after the log is gone.
 * @param {any} target
 * @param {{ cause: string, hash?: string, message?: string, error?: string }} detail
 * @param {Record<string, any>} [row] what else the row carries (the release's hash, title and link, or the earlier event)
 */
async function failed (target, detail, row = {}) {
  await record(target, {
    ...row,
    anilistId: target.anilistId,
    episode: target.nextEpisode,
    status: 'failed',
    reason: 'enqueue_failed',
    detail,
    displayTitle: target.displayTitle,
    cover: target.cover,
    updatedAt: Date.now()
  })
  return { ok: false, reason: /** @type {const} */ ('enqueue_failed'), detail }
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
 * Stage the release the index server delivered (or POST /rank picked) into Shiru torrents, or SABnzbd/NZBGet for an NZB, and claim
 * the ledger on success. The server's hand-off is the plan: its episodes, season, extras and the files its walk proved
 * (`selectedFiles`); the app plans no delivery of its own.
 *
 * A failure is recorded on the episode's row as a cause (`detail.cause`), which reasons.js words for the poster's mark. Nothing is
 * toasted from here: this also runs in unattended checks, and after a click the caller says what happened. The technical
 * particulars go to the log.
 * @param {{ item?: any, target?: any, event?: any, matchedEpisode?: number | null,
 *   served?: { handoff: any, selectedFiles: Array<{ index: number, path: string | null }> } | null }} [o]
 *   `served`: the server's hand-off for the release (servedDelivery.js `servedDeliveryFor` / `rankedDeliveryFor`).
 */
export async function enqueueCandidate ({ item, target, event, matchedEpisode, served = null } = {}) {
  if (!item || !target?.anilistId || !served) {
    debug('enqueue called without a served release or an AniList target')
    return { ok: false, reason: /** @type {const} */ ('enqueue_failed'), detail: { cause: 'missing_candidate' } }
  }

  if (item.kind === 'nzb') {
    return enqueueNzbCandidate({ item, target, event, served })
  }

  // Keep the enqueue identity rule identical to the benchmark and payload resolver. A
  // magnet-only legacy row may still state a literal v1 btih, but an invalid explicit field
  // remains a fail-closed rejection rather than being silently replaced by URL text.
  const hash = selectedTorrentV1InfoHash(item)
  const trackers = settings.value?.trackers || []
  // A merged index row can retain more than one direct .torrent mirror for the same hash.
  // Keep their order here so the resolver exhausts every hash-bound direct option before it
  // falls back to a magnet for that exact selected hash.
  // The index server's hand-off comes first: the listing's public .torrent its pipeline delivered (`answer.handoff.torrentUrl`),
  // used only when that answer delivered this same hash. The resolver still proves the bytes' hash.
  const servedUrl = servedTorrentMetadataUrl(releaseIndexClient()?.answer(target), hash)
  const directMetadataUrls = [...new Set([servedUrl, ...directTorrentMetadataUrls(item)].filter(Boolean))]
  const torrentID = directMetadataUrls[0] || normalizeTorrentId(item, trackers)

  if (!torrentID) {
    debug('no magnet or torrent link on the served release', hash)
    return failed(target, { cause: 'missing_torrent_id', hash: hash || undefined }, { ...(event || {}) })
  }
  /** What a failed row of this release carries. */
  const release = { hash: hash || undefined, title: item.title, link: torrentID }
  // Its uploader's mark on its site, kept beside the hash of a download that was taken (removedReleaseWatch.js asks about the
  // others first). Written as false too: a row keeps its fields, and an earlier release's mark must not stay on this one.
  const trusted = item.trusted === true

  if (await isAlreadyLocal(target.anilistId, target.nextEpisode)) {
    const ready = {
      anilistId: target.anilistId,
      episode: target.nextEpisode,
      status: /** @type {const} */ ('ready'),
      reason: /** @type {const} */ ('already_local'),
      group: event?.group,
      hash: hash || undefined,
      title: item.title,
      link: torrentID,
      trusted,
      displayTitle: target.displayTitle,
      cover: target.cover,
      updatedAt: Date.now()
    }
    await record(target, ready)
    if (!target.beside) await SEASONAL.markSeen({ infoHash: hash, guid: item.guid, anilistId: target.anilistId, episode: target.nextEpisode })
    debug(`already local ${target.anilistId}:${target.nextEpisode}`)
    try {
      const { notifyGrabReady } = await import('./notify.js')
      await notifyGrabReady(ready, { force: true })
    } catch (_) {}
    return { ok: true, alreadyLocal: true, event: ready }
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
    // The app's own download on an install that has not said where downloads go and holds none yet: it waits, and says so on
    // the episode (reasons.js `needs_download_folder`). Not a failure: the next check, or the viewer's answer, looks again.
    const folderAnswer = target.userInitiated ? 'go' : await folderAnswerFor(api)
    if (folderAnswer === 'wait') {
      await record(target, {
        anilistId: target.anilistId,
        episode: target.nextEpisode,
        status: 'skipped',
        reason: 'needs_download_folder',
        title: item.title,
        displayTitle: target.displayTitle,
        cover: target.cover,
        updatedAt: Date.now()
      })
      return { ok: false, reason: /** @type {const} */ ('needs_download_folder') }
    }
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
      debug('the torrent worker is not connected yet; nothing staged', hash)
      return failed(target, { cause: 'webtorrent_unavailable', hash: hash || undefined }, release)
    }

    // The release's own .torrent, proven by its info hash, or a magnet for that hash (torrentPayload.js); the worker checks it again.
    const resolved = await resolveVerifiedTorrentStagePayload(torrentID, hash, { directUrls: directMetadataUrls, trackers, title: item.title })
    const stageId = resolved.payload
    if (!stageId) {
      debug('no .torrent or magnet proved to be the picked release; nothing staged', hash, resolved.error)
      return failed(target, { cause: 'torrent_metadata_identity_failed', hash: hash || undefined, error: resolved.error }, release)
    }
    const stageLink = typeof stageId === 'string' ? stageId : torrentID
    const seasonalPath = String(getSeasonalSettings().downloadPath || '').trim()
    const downloadPath = seasonalPath || undefined
    // The server's plan (servedDelivery.js): its episodes, season, extras, and the files its walk proved as the file hints, which the
    // worker takes only while each sits at its index under the same path (torrentDelivery.js).
    const deliveryPlan = {
      wantedEpisodes: served.handoff?.wantedEpisodes ?? served.handoff?.deliveryPlan?.wantedEpisodes ?? [matchedEpisode ?? target.nextEpisode],
      seasonHint: served.handoff?.seasonHint ?? null,
      extrasTarget: !!served.handoff?.extrasTarget,
      extrasKind: served.handoff?.extrasKind ?? null,
      fileIndexHints: servedFileIndexHints(served.selectedFiles)
    }
    await api.stage(
      stageId,
      { media, episode: target.nextEpisode },
      hash || undefined,
      downloadPath,
      deliveryPlan.wantedEpisodes,
      {
        // Who started it. The app's own download (downloadFolder.js: asked, and on a new install it waited above); one the
        // viewer asked for by hand (Retry, "download now") waits for the question like any download by hand.
        unattended: !target.userInitiated,
        // This install already downloads (its lists, or AutoGrab's record of a download): stage() need not look again.
        ...(folderAnswer === 'go-and-ask' ? { holdsDownloads: true } : {}),
        targetMediaId: target.anilistId,
        targetEpisode: target.nextEpisode,
        ...(deliveryPlan.seasonHint ? { seasonHint: deliveryPlan.seasonHint } : {}),
        ...(deliveryPlan.extrasTarget || deliveryPlan.fileIndexHints?.length
          ? {
              ...(deliveryPlan.extrasTarget ? { extrasTarget: true, extrasKind: deliveryPlan.extrasKind } : {}),
              ...(deliveryPlan.fileIndexHints?.length ? { fileIndexHints: deliveryPlan.fileIndexHints } : {})
            }
          : {})
      }
    )

    if (hash) {
      const landed = await waitUntilStaged(hash, api, STAGE_WAIT_MS)
      if (!landed) {
        debug(`the torrent did not appear within ${STAGE_WAIT_MS / 1000} s of staging it`, hash, resolved.kind, String(stageLink).slice(0, 140))
        return failed(target, { cause: 'stage_timeout', hash }, { ...release, link: stageLink })
      }
    }

    const queued = {
      anilistId: target.anilistId,
      episode: target.nextEpisode,
      status: /** @type {const} */ ('queued'),
      group: event?.group,
      hash: hash || undefined,
      title: item.title,
      link: stageLink,
      trusted,
      displayTitle: target.displayTitle,
      cover: target.cover,
      updatedAt: Date.now()
    }
    await record(target, queued)
    debug(`queued ${target.displayTitle} ep${target.nextEpisode}`)
    return { ok: true, event: queued }
  } catch (e) {
    debug('stage failed', hash, e?.stack || e?.message || String(e))
    return failed(target, { cause: 'stage_exception', hash: hash || undefined, error: String(e?.message || e).slice(0, 180) }, release)
  }
}

/**
 * Hand NZB to SABnzbd / NZBGet.
 * @param {{ item: any, target: any, event?: any, served: { selectedFiles?: Array<{ index: number, path: string | null }> } }} opts
 */
async function enqueueNzbCandidate ({ item, target, event, served }) {
  const usenet = getSeasonalSettings().usenet || {}
  if (!usenet.enabled) return failed(target, { cause: 'usenet_disabled' }, { ...(event || {}) })

  // An index-served post carries its identity only: the link is the indexer's own, keyed with the user's key at fetch time; a served
  // row's own link is never used (nzbDelivery.js, the modal's hand queue reads the same).
  const nzbUrl = nzbDownloadUrl(item, usenet)
  if (!nzbUrl) {
    // The one stored message the poster shows (reasons.js): it names the site that needs a key.
    return failed(target, {
      cause: 'usenet_key_missing',
      message: `This download is on ${item.nzb?.indexer || 'a Usenet site'}. Add your key for that site in Settings → Seasonal → Usenet to download it.`
    }, { ...(event || {}) })
  }
  const res = await SEASONAL.enqueueNzb({
    ...usenetAppSignIn(usenet),
    category: usenet.category,
    nzbUrl,
    // Only the NZB's own indexer gets a key (usenetIndexers.js); Anime Tosho's NZBs are fetched without one.
    ...nzbFetchAuth(nzbUrl, usenet),
    name: item.title || target.displayTitle,
    // The files the server's Usenet screen proved: the client is handed an NZB of those alone.
    // Its repair data goes with it, whoever posted it (owner 2026-11-12 "bring repair everywhere"; nzbSelection.js).
    // With no proven files this is still an automatic download: the post's videos and what belongs to them by the NZB's own
    // file names, never the whole post, and nothing at all of a post that names no video (security audit 2026-11-12).
    selection: servedNzbSelection(served?.selectedFiles) || { automatic: true }
  })

  if (!res?.ok) {
    debug('the Usenet download was not handed over', res?.error)
    // Not the download program's refusal when the post named no video: the app itself did not hand it over.
    // Nor when the day's limit for the post's Usenet site is used up (the app's own stop: newznab.js `dailyLimit`).
    const detail = res?.notAutomatic ? { cause: 'usenet_no_video' } : USENET_DAY_LIMIT.test(String(res?.error || '')) ? { cause: 'usenet_day_limit' } : { cause: 'nzb_client_error' }
    return failed(target, detail, { ...(event || {}), title: item.title, link: nzbUrl })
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
    detail: { message: `NZB queued in ${usenet.client || 'sabnzbd'}`, cause: 'nzb_queued' },
    // The program's own number for the job: the next checks ask it how the job ended (nzbJobRetry.js).
    nzbJob: nzbJobOf({ client: usenet.client || 'sabnzbd', id: res.id, post: postOf(item) })
  }
  await SEASONAL.upsertGrab(queued)
  if (item.infoHash) {
    try { await SEASONAL.markSeen({ infoHash: item.infoHash, title: item.title, anilistId: target.anilistId, episode: target.nextEpisode }) } catch (_) {}
  }
  debug(`queued_nzb ${target.displayTitle} ep${target.nextEpisode}`)
  return { ok: true, queuedNzb: true, event: queued }
}

