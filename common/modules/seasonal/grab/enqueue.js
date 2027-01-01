/**
 * Enqueue AutoGrab candidates into Shiro's torrent stack (renderer-side).
 * Uses stock `stage()` — never a second WebTorrent client.
 * Torrent modules are imported lazily to avoid boot-time circular deps.
 */
import { cache, caches } from '@/modules/cache.js'
import { settings } from '@/modules/settings.js'
import { SEASONAL } from '@/modules/bridgeShiro.js'
import { getSeasonalSettings } from '../settings.js'
import { directTorrentMetadataUrls, normalizeTorrentId, selectedTorrentV1InfoHash } from './torrentId.js'
import { servedTorrentMetadataUrl } from './servedTorrentUrl.js'
import { resolveVerifiedTorrentStagePayload } from './torrentPayload.js'
import { noteLinkMismatch } from './linkMismatch.js'
import { servedFileIndexHints } from '../../torrentDelivery.js'
import { filmMark, isFilm } from '../../anime/filmFile.js'
import { nzbFetchAuth } from './usenetIndexers.js'
import { nzbDownloadUrl, servedNzbSelection, servedNzbSpan } from './nzbDelivery.js'
import { nzbJobOf, postOf, failedPostsOf, withFailedPost, withPostAside, postsAside } from './nzbJobRetry.js'
import { usenetAppSignIn } from './usenetAppSignIn.js'
import { USENET_DAY_LIMIT, usenetAppTrouble } from '@/modules/plainWords.js'
import { releaseIndexClient } from './releaseIndexClient.js'
import { openUsenetJob, usenetPostFailed } from './usenetJobs.js'
import { refusedAs, forgetRefused, refusedRow } from './refusedReleases.js'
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
 * True only if Shiro has a strict child-file proof for this exact media+episode.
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
    if (expected) return hashes.some((hash) => String(hash || '').trim().toLowerCase() === expected)
    if (hashes.length > 0) return true
    // Not with the torrent engine: a file in a Library folder, or one the built-in Usenet downloader saved (the Library's own
    // list; a guessed match does not count).
    const { libraryHasEpisode } = await import('@/modules/library/diskMap.js')
    return libraryHasEpisode(anilistId, episode)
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

/** Whether automatic downloads were switched off since the check picked this (client.js gives its own targets `isWanted`). @param {any} target */
const isSwitchedOff = (target) => target?.isWanted?.() === false
/** Nothing starts then, and the episode's record is what it was before. @param {any} target */
async function switchedOff (target) {
  debug(`switched off meanwhile: ${target.anilistId}:${target.nextEpisode} is not downloaded`)
  await target.takeBack?.()
  return { ok: false, reason: /** @type {const} */ ('disabled') }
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
  while (Date.now() - start < timeoutMs && !refusedAs(h)) {
    if (findActiveTorrent(h, api) || hashInTorrentCache(h)) return true
    await new Promise((r) => setTimeout(r, STAGE_POLL_MS))
  }
  return !!(findActiveTorrent(h, api) || hashInTorrentCache(h))
}

/**
 * Stage the release the index server delivered (or POST /rank picked) into Shiro torrents, or SABnzbd/NZBGet for an NZB, and claim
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
      // Not this very release in the torrent engine: the file here is another one, and its note must not fetch this one.
      await notifyGrabReady(ready, { force: true, saved: !hash || !(await isAlreadyLocal(target.anilistId, target.nextEpisode, hash)) })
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
    // A link that answered with another file is noted locally so the release's row says so (R132).
    const wrongLink = resolved?.mismatches?.[0]
    if (wrongLink?.url && hash) {
      try { noteLinkMismatch({ link: wrongLink.url, got: wrongLink.got ?? null, expected: String(hash).toLowerCase() }) } catch {}
    }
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
      // With the catalogue episode asked: a file of several episodes then carries which catalogue episodes it holds.
      fileIndexHints: servedFileIndexHints(served.selectedFiles, target.nextEpisode)
    }
    if (isSwitchedOff(target)) return await switchedOff(target)
    if (hash) forgetRefused(hash)
    const stageRes = await api.stage(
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
    if (stageRes?.cancelled) {
      return { ok: false, cancelled: true, reason: 'cancelled' }
    }

    if (hash) {
      const landed = await waitUntilStaged(hash, api, STAGE_WAIT_MS)
      const why = refusedAs(hash)
      if (why) {
        const flags = await SEASONAL.ledgerFlags({ anilistId: target.anilistId, episode: target.nextEpisode })
        const row = refusedRow({ besideLost: flags?.besideLost }, hash, why)
        // A second download beside a silent one: only that it is left out from now on.
        if (target.beside) { if (row.besideLost) await SEASONAL.upsertGrab({ anilistId: target.anilistId, episode: target.nextEpisode, besideLost: row.besideLost }) }
        else await record(target, { ...release, anilistId: target.anilistId, episode: target.nextEpisode, displayTitle: target.displayTitle, cover: target.cover, ...row })
        return { ok: false, reason: row.reason }
      }
      if (!landed) {
        debug(`the torrent did not appear within ${STAGE_WAIT_MS / 1000} s of staging it`, hash, resolved.kind, String(stageLink).slice(0, 140))
        return failed(target, { cause: 'stage_timeout', hash }, { ...release, link: stageLink })
      }
    }

    const isMultiEpisodeBatch = Array.isArray(deliveryPlan.wantedEpisodes) && deliveryPlan.wantedEpisodes.length > 1 && !deliveryPlan.fileIndexHints?.length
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
      ...(isMultiEpisodeBatch ? { detail: { multiEpisodeBatch: true, wantedEpisodes: deliveryPlan.wantedEpisodes } } : {}),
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

/** What the built-in Usenet download says went wrong, by what can be done about it (seasonal/usenetFetch.js reasons). */
const DIRECT = {
  // The post itself cannot be had this way. A download program can repair missing or damaged parts and unpack archives.
  program_helps: ['needs_extraction', 'incomplete', 'corrupt'],
  // Never this post again for this episode (when no program is set to try it).
  post: ['needs_extraction', 'incomplete', 'corrupt', 'bad_nzb', 'unsafe_file'],
  disk: ['no_space', 'cannot_write']
}

/**
 * The built-in Usenet download of an automatic download (owner 2026-11-11 "include built in usent edownlaoder"): the same
 * call the release window makes (ReleaseSearch.svelte `queueNzb`), into the folder downloads go to, of the files the server
 * proved or, with none proved, the post's videos and what belongs to them.
 *
 * It takes minutes, so no check waits for it: the record says that it runs (`usenetJob`, its id in usenetJobs.js), and is written
 * again when it is over.
 * @param {{ item: any, target: any, event?: any, served: any, usenet: any, nzbUrl: string, programSet: boolean, destDir: string, job: ReturnType<typeof openUsenetJob> }} o
 * @returns {Promise<{ done: any } | { next: 'program' } | { failed: any }>} `done`: the episode is here; `next`: the download
 *   program is the route for this post; `failed`: the hand-over's result
 */
async function downloadNzbBuiltIn ({ item, target, event, served, usenet, nzbUrl, programSet, destDir, job }) {
  const row = { ...(event || {}), title: item.title, link: nzbUrl, usenetJob: null }
  const at = { anilistId: target.anilistId, episode: target.nextEpisode }
  /** Whether the record still stands for this download: the viewer may have watched past the episode, or put it aside. */
  const isOurs = async () => (await SEASONAL.ledgerFlags(at))?.grabUsenetJob === job.id
  let isOver = false
  let isArriving = false
  // Still waiting for its turn when automatic downloads are switched off: it does not start.
  let isWaiting = false
  let isOff = false
  const stopWhenOff = () => {
    if (!isWaiting || isOff || !isSwitchedOff(target)) return
    isOff = true
    SEASONAL.cancelNzbDirect(job.id)
  }
  const unfollow = target.isWanted ? settings.subscribe?.(stopWhenOff) : null
  const direct = await job.run({
    nzbUrl,
    ...nzbFetchAuth(nzbUrl, usenet),
    provider: usenet.provider,
    destDir,
    name: item.title || target.displayTitle,
    automatic: !target.userInitiated,
    selection: servedNzbSelection(served?.selectedFiles) || autoSelectionOf(target, served)
  }, (p) => {
    isWaiting = !!p.waiting
    stopWhenOff()
    if (isArriving || !(p.received > 0)) return
    isArriving = true
    isOurs().then((ours) => { if (ours && !isOver) return SEASONAL.upsertGrab({ ...at, status: 'downloading' }) }).catch(() => {})
  })
  isOver = true
  unfollow?.()
  if (!(await isOurs())) {
    debug(`the record of ${target.anilistId}:${target.nextEpisode} is no longer this download's`)
    if (direct?.ok) await listNzbFile({ target, served, direct })
    return { failed: { ok: false, cancelled: true, reason: 'cancelled' } }
  }
  if (isOff && !direct?.ok && !job.isStopped()) return { failed: await switchedOff(target) }
  if (job.isStopped() && !direct?.ok) {
    // As a download removed in Downloads: not wanted for now, so the next check does not start it again.
    await SEASONAL.declineGrab({ ...at, reason: 'removed' })
    return { failed: { ok: false, cancelled: true, reason: 'cancelled' } }
  }
  if (direct?.ok) {
    const ready = {
      ...(event || {}),
      anilistId: target.anilistId,
      episode: target.nextEpisode,
      status: /** @type {const} */ ('ready'),
      reason: /** @type {const} */ ('usenet_downloaded'),
      group: event?.group,
      hash: item.infoHash || undefined,
      title: item.title,
      link: nzbUrl,
      displayTitle: target.displayTitle,
      cover: target.cover,
      updatedAt: Date.now(),
      // Where the file is: nothing else holds it (the torrent engine does not).
      detail: { cause: 'usenet_downloaded', path: direct.path || null },
      nzbJob: null,
      usenetJob: null
    }
    await SEASONAL.upsertGrab(ready)
    if (item.infoHash) {
      try { await SEASONAL.markSeen({ infoHash: item.infoHash, title: item.title, anilistId: target.anilistId, episode: target.nextEpisode }) } catch (_) {}
    }
    await listNzbFile({ target, served, direct })
    debug(`downloaded over Usenet ${target.displayTitle} ep${target.nextEpisode}`)
    try {
      const { notifyGrabReady } = await import('./notify.js')
      await notifyGrabReady(ready, { force: true })
    } catch (_) {}
    return { done: { ok: true, usenetDownloaded: true, event: ready } }
  }
  const reason = String(direct?.reason || 'connection')
  debug('the built-in Usenet download did not finish', reason)
  if (reason === 'day_limit') return { failed: await failed(target, { cause: 'usenet_day_limit' }, row) }
  if (reason === 'key_refused') return { failed: await failed(target, { cause: 'usenet_key_refused' }, row) }
  if (programSet && (reason === 'no_provider' || DIRECT.program_helps.includes(reason))) return { next: 'program' }
  if (DIRECT.post.includes(reason)) {
    // Remembered for this episode, so the next check picks without this post (client.js reads `nzbFailed`).
    let failedPosts = []
    try { failedPosts = failedPostsOf(await SEASONAL.ledgerFlags({ anilistId: target.anilistId, episode: target.nextEpisode })) } catch (_) {}
    const result = await failed(target, { cause: reason === 'unsafe_file' ? 'usenet_unsafe_file' : 'usenet_post_unusable' }, { ...row, nzbFailed: withFailedPost(failedPosts, postOf(item)) })
    return { failed: { ...result, postFailed: !!postOf(item) } }
  }
  if (DIRECT.disk.includes(reason)) return { failed: await failed(target, { cause: 'usenet_not_saved' }, row) }
  if (reason === 'post_gone' || reason === 'site_unreachable') {
    return { failed: await siteDidNotGive(target, item, await failed(target, { cause: reason === 'post_gone' ? 'usenet_post_gone' : 'usenet_site_unreachable' }, row)) }
  }
  return { failed: await failed(target, { cause: reason === 'account_full' ? 'usenet_account_full' : 'usenet_server_trouble' }, row) }
}

/**
 * Its Usenet site did not give a post: noted on the episode's record (nzbJobRetry.js `withPostAside`). Once the post is left out,
 * `postFailed` says so, and another copy gets its turn.
 * @param {any} target @param {any} item @param {{ ok: false, reason: any, detail: any }} result
 */
async function siteDidNotGive (target, item, result) {
  const post = postOf(item)
  const cause = result.detail?.cause
  if (!post || !['usenet_post_gone', 'usenet_site_unreachable'].includes(cause)) return result
  const at = { anilistId: target.anilistId, episode: target.nextEpisode }
  const nzbAside = withPostAside((await SEASONAL.ledgerFlags(at))?.nzbAside, post, { isGone: cause === 'usenet_post_gone' })
  await SEASONAL.upsertGrab({ ...at, reason: result.reason, nzbAside })
  return { ...result, postFailed: postsAside({ nzbAside }).includes(post) }
}

/** Why a post was not handed to the download program: the Usenet site's doing, the program's, or that it was not reached. @param {any} res */
function notHandedOver (res) {
  if (res?.notAutomatic) return 'usenet_no_video'
  if (res?.reason === 'key_refused') return 'usenet_key_refused'
  if (res?.reason === 'day_limit' || USENET_DAY_LIMIT.test(String(res?.error || ''))) return 'usenet_day_limit'
  if (res?.reason === 'post_gone') return 'usenet_post_gone'
  if (res?.reason === 'site_unreachable') return 'usenet_site_unreachable'
  if (res?.reason === 'bad_nzb') return 'usenet_post_unusable'
  const trouble = usenetAppTrouble(res?.error)
  return trouble === 'silent' ? 'usenet_app_silent' : trouble === 'address' ? 'usenet_app_address' : 'nzb_client_error'
}

/**
 * On the Library's list at once: nothing else knows this file is here (the torrent engine does not hold it). A file the server
 * proved for the episode is kept as that episode against a later match by its name, with what it holds when it holds several
 * (5.28, as the torrent path keeps it): a file named "02" that holds episodes 6 to 10 is listed and counted as them.
 */
async function listNzbFile ({ target, served, direct }) {
  const proven = servedNzbSelection(served?.selectedFiles) != null
  const span = proven ? servedNzbSpan(served?.selectedFiles, target.nextEpisode) : null
  try { (await import('@/modules/library/diskMap.js')).recordDownloadedFile({ path: direct.path, mediaId: target.anilistId, episode: target.nextEpisode, size: direct.bytes, span, proven }) } catch (_) {}
}

/** What an automatic download takes of a post the server proved no files of (nzbSelection.js). */
const autoSelectionOf = (target, served) => ({
  automatic: true,
  episodes: [target.nextEpisode],
  ...(isFilm(target.media || cache.getMedia?.(target.anilistId)) ? filmMark(target.media || cache.getMedia?.(target.anilistId)) : {}),
  ...(served?.handoff?.seasonHint ? { seasonHint: served.handoff.seasonHint } : {}),
  ...(served?.handoff?.extrasTarget ? { extrasTarget: true, extrasKind: served.handoff.extrasKind ?? null } : {})
})

/**
 * A Usenet post for an automatic download: the built-in downloader when a Usenet account is set, SABnzbd / NZBGet for what
 * it cannot do and when no account is set.
 * @returns {Promise<any>} with the built-in downloader it answers once the download is on its way; `finished` resolves with how it ended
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
  const programSet = !!(String(usenet.clientUrl || '').trim() && String(usenet.clientApiKey || '').trim())
  const providerSet = !!(String(usenet.provider?.host || '').trim() && String(usenet.provider?.user || '').trim())
  if (providerSet) {
    // AutoGrab's own folder when it has one, else the app's. Never a temporary folder: with none chosen the viewer is asked
    // where downloads go, and this download starts at a later check.
    const destDir = String(getSeasonalSettings().downloadPath || settings.value?.torrentPathNew || '').trim()
    if (!destDir) {
      try { (await import('@/modules/downloadFolder.js')).askForAutomaticDownload() } catch (_) {}
      return failed(target, { cause: 'usenet_no_folder' }, { ...(event || {}), title: item.title, link: nzbUrl })
    }
    if (isSwitchedOff(target)) return switchedOff(target)
    const job = openUsenetJob({ anilistId: target.anilistId, episode: target.nextEpisode, title: item.title || target.displayTitle })
    // No fingerprint on it: the torrent engine does not hold this download, so its lists say nothing of it (statusBridge.js).
    const running = { ...(event || {}), anilistId: target.anilistId, episode: target.nextEpisode, status: /** @type {const} */ ('queued'), hash: undefined, title: item.title, link: nzbUrl, displayTitle: target.displayTitle, cover: target.cover, nzbJob: null, usenetJob: job.id, updatedAt: Date.now() }
    try {
      await SEASONAL.upsertGrab(running)
    } catch (e) {
      job.close()
      throw e
    }
    const finished = (async () => {
      let result
      try {
        const builtIn = await downloadNzbBuiltIn({ item, target, event, served, usenet, nzbUrl, programSet, destDir, job })
        result = 'done' in builtIn ? builtIn.done : 'failed' in builtIn ? builtIn.failed : await handToProgram({ item, target, event: { ...(event || {}), usenetJob: null }, served, usenet, nzbUrl })
        // A post that names no video, or cannot be read, will be no better at the next check (client.js remembers the ones it waits for).
        if (['usenet_no_video', 'usenet_post_unusable'].includes(result.detail?.cause) && !result.postFailed && postOf(item)) {
          const flags = await SEASONAL.ledgerFlags({ anilistId: target.anilistId, episode: target.nextEpisode })
          await SEASONAL.upsertGrab({ anilistId: target.anilistId, episode: target.nextEpisode, nzbFailed: withFailedPost(failedPostsOf(flags), postOf(item)) })
          result = { ...result, postFailed: true }
        }
      } catch (e) {
        debug('what a built-in Usenet download ended with could not be recorded', e)
        result = { ok: false, reason: 'enqueue_failed', detail: { cause: 'usenet_server_trouble' } }
      } finally { job.close() }
      if (result.detail?.cause && target.userInitiated) {
        try { (await import('./notify.js')).tellUsenetFailed(target, result.detail.cause) } catch (_) {}
      }
      if (result.postFailed) usenetPostFailed({ anilistId: target.anilistId, episode: target.nextEpisode }).catch((e) => debug('looking for another download failed', e))
      return result
    })()
    if (target.userInitiated) import('./notify.js').then(({ showUsenetJob }) => showUsenetJob(job.id, target)).catch(() => {})
    return { ok: true, usenetStarted: true, event: running, finished }
  } else if (!programSet) {
    // Usenet is on with neither an account nor a program: nothing to hand it to (usenetReady.js keeps such picks away; this
    // is for a setting changed since the pick).
    return failed(target, { cause: 'usenet_not_set_up' }, { ...(event || {}), title: item.title, link: nzbUrl })
  }
  return handToProgram({ item, target, event, served, usenet, nzbUrl })
}

/** The post goes to the viewer's download program (SABnzbd / NZBGet), and the record keeps the job's number. */
async function handToProgram ({ item, target, event, served, usenet, nzbUrl }) {
  if (isSwitchedOff(target)) return switchedOff(target)
  const res = await SEASONAL.enqueueNzb({
    ...usenetAppSignIn(usenet),
    category: usenet.category,
    nzbUrl,
    // Only the NZB's own indexer gets a key (usenetIndexers.js); Anime Tosho's NZBs are fetched without one.
    ...nzbFetchAuth(nzbUrl, usenet),
    name: item.title || target.displayTitle,
    // The files the server's Usenet screen proved: the client is handed an NZB of those alone.
    // Its repair data goes with it, whoever posted it (owner 2026-11-12 "bring repair everywhere"; nzbSelection.js).
    // With no proven files this is still an automatic download: the episode's videos and what belongs to them by the NZB's own
    // file names, never the whole batch pack, and nothing at all of a post that names no video (security audit 2026-11-12).
    selection: servedNzbSelection(served?.selectedFiles) || autoSelectionOf(target, served)
  })

  if (!res?.ok) {
    debug('the Usenet download was not handed over', res?.error)
    const detail = { cause: notHandedOver(res) }
    return siteDidNotGive(target, item, await failed(target, detail, { ...(event || {}), title: item.title, link: nzbUrl }))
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

