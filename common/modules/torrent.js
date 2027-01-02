import { files, nowPlaying as media } from '@/components/MediaHandler.svelte'
import { page } from '@/modules/navigation.js'
import { settings, debugStore } from '@/modules/settings.js'
import { cache, caches } from '@/modules/cache.js'
import { SUPPORTS } from '@/modules/support.js'
import { status } from '@/modules/networking.js'
import { writable } from 'simple-store-svelte'
import { toast } from 'svelte-sonner'
import { capitalize, equalsIgnoreCase } from '@/modules/util.js'
import { plainTorrentNotice } from '@/modules/plainWords.js'
import { askLinkDownload, ownDownload, linkedMagnet } from '@/modules/linkDownload.js'
import { startEphemeralW2GCleanup, trackEphemeralW2G, touchEphemeralW2G, promoteEphemeralW2G, sweepEphemeralW2G } from '@/modules/w2g/ephemeralDownloads.js'
import { showLinkQuestion } from '@/modules/linkQuestion.js'
import { errorDetailsOn } from '@/modules/errorDetails.js'
import clipboard from '@/modules/lib/clipboard.js'
import { clearSeasonalRuntimeProofs, replaceSeasonalFileMappings, setHash, provenFileHash } from '@/modules/anime/animehash.js'
import { TORRENT, ELECTRON } from '@/modules/bridge.js'
import { playbackEpisode, stagedEpisodeList, createEpisodeRowMemory, createOnceGate, createStagedTargetMemory } from '@/modules/torrentEpisodes.js'
import { normalizeFileIndexHints, manualDeliveryOpts } from '@/modules/torrentDelivery.js'
import { filmMark } from '@/modules/anime/filmFile.js'
import { makeEngineConnect } from '@/modules/engineConnect.js'
import { makeStageReplay, droppedLine } from '@/modules/stageReplay.js'
import { askDownloadFolderOnce, automaticDownloadMay, askForAutomaticDownload } from '@/modules/downloadFolder.js'
import { servedChoiceOf, withServed } from '@/modules/servedChoice.js'
import { takePlayTurn, watchPlayerFile } from '@/modules/playTurn.js'
import { get } from 'svelte/store'
import equal from 'fast-deep-equal/es6'
import Debug from 'debug'
const debug = Debug('ui:torrent')

watchPlayerFile(() => files.value?.[0])

const excludedToastMessages = ['no buffer space', 'localDescription']
export const torrentRx = /^(?:magnet:\?|(?:[a-f0-9]{40}|[a-z2-7]{32})$|https?:\/\/[^\s?#]+\.torrent(?:[?#][^\s]*)?$)/i

/** Whether pasted text is a magnet link, infohash, or `.torrent` link. @param {string} raw */
export function isDownloadLinkText (raw) {
  const trimmed = String(raw || '').trim()
  return Boolean(trimmed && torrentRx.test(trimmed))
}

/** Open a pasted magnet link, infohash, or `.torrent` URL as the viewer's own act. @param {string} raw */
export function openPastedDownloadLink (raw) {
  const trimmed = String(raw || '').trim()
  if (!trimmed || !torrentRx.test(trimmed)) return false
  media.value = { torrent: true }
  add(trimmed, null, null, true)
  return true
}
let _settings

// A seasonal proof is valid only for the background-worker instance and stage run that
// observed its `File#done` event. These values never enter persistent cache state.
let seasonalProofSequence = 0
let seasonalProofSessionId = nextSeasonalProofToken('worker')
const seasonalProofRuns = new Map()
const terminalSeasonalProofRuns = new Set()

function nextSeasonalProofToken (prefix) {
  seasonalProofSequence += 1
  // A renderer reload resets the sequence, and Date.now alone can repeat across a rapid
  // crash/reconnect. Add per-process entropy so a buffered old-port message can never look
  // like the new worker merely because both were created in the same millisecond.
  const entropy = typeof globalThis.crypto?.randomUUID === 'function'
    ? globalThis.crypto.randomUUID().replaceAll('-', '')
    : `${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`
  return `${prefix}-${Date.now().toString(36)}-${seasonalProofSequence.toString(36)}-${entropy}`
}

function normalizedSeasonalProofHash (value) {
  const hash = String(value || '').trim().toLowerCase()
  return /^[a-f0-9]{40,64}$/.test(hash) ? hash : ''
}

function beginSeasonalProofRun (hash) {
  const normalizedHash = normalizedSeasonalProofHash(hash)
  if (!normalizedHash) return null
  const existing = seasonalProofRuns.get(normalizedHash)
  // UI stores update asynchronously, so they cannot decide whether a duplicate stage joins
  // the same worker object. Reuse the renderer's current run until an explicit terminal
  // worker event/untrack invalidates it; this prevents a rapid second target from creating
  // a token the worker will correctly reject as stale.
  if (existing?.sessionId === seasonalProofSessionId && !terminalSeasonalProofRuns.has(normalizedHash)) return existing
  const run = { sessionId: seasonalProofSessionId, runId: nextSeasonalProofToken('stage') }
  seasonalProofRuns.set(normalizedHash, run)
  terminalSeasonalProofRuns.delete(normalizedHash)
  // A prior worker's File#done observation is not evidence for a new swarm run.
  clearSeasonalRuntimeProofs(normalizedHash)
  return run
}

/**
 * Ask the engine whether a downloaded episode's file is on disk as its release says (client/lib/diskProof.js). The answer comes
 * as a file proof like a finished download's, then as a yes or no (statusBridge.js `diskProofAnswered`). No request leaves the
 * computer.
 * @param {string} hash the download @param {number} mediaId @param {number} episode
 * @returns {boolean} whether the engine was asked
 */
export function proveOnDisk (hash, mediaId, episode) {
  if (typeof TORRENT.proveOnDisk !== 'function' || typeof TORRENT.onSeasonalDiskProof !== 'function') return false
  const run = beginSeasonalProofRun(hash)
  if (!run) return false
  TORRENT.proveOnDisk({ hash: normalizedSeasonalProofHash(hash), targetMediaId: mediaId, targetEpisode: episode, seasonalProofSessionId: run.sessionId, seasonalProofRunId: run.runId })
  return true
}

function forgetSeasonalProofRun (hash) {
  const normalizedHash = normalizedSeasonalProofHash(hash)
  if (!normalizedHash) return
  seasonalProofRuns.delete(normalizedHash)
  terminalSeasonalProofRuns.delete(normalizedHash)
  clearSeasonalRuntimeProofs(normalizedHash)
}

function rotateSeasonalProofSession () {
  seasonalProofSessionId = nextSeasonalProofToken('worker')
  seasonalProofRuns.clear()
  terminalSeasonalProofRuns.clear()
  clearSeasonalRuntimeProofs()
}

export const loadingSession = writable(!SUPPORTS.isTV)
export const loadedTorrent = writable({})
export const stagingTorrents = writable([])
/** Torrents resumed here and not yet listed again by the worker: hash -> when (`stage`, `onStats`). */
const resumedAt = new Map()
const RESUME_GRACE_MS = 20_000
/** Torrents optimistically removed in the UI while the worker finishes untracking: lowerHash -> when (`untrack`, `onStats`). */
const untrackingAt = new Map()
const UNTRACK_GRACE_MS = 30_000
/** Downloads being removed: how many removals the engine has not reported yet, and whether the release was asked for again since (`removalReported`). @type {Map<string, { removals: number, isAskedAgain: boolean }>} */
const leaving = new Map()
function noteRemoval (hash) {
  const key = String(hash).toLowerCase()
  leaving.set(key, { removals: (leaving.get(key)?.removals || 0) + 1, isAskedAgain: false })
}
/**
 * The engine removed a download. Deleting its files can take a while: what is kept for the release is the new download's by then, when it was
 * asked for again meanwhile.
 * @returns {boolean} whether what is kept for it is to be forgotten
 */
function removalReported (hash) {
  const key = String(hash).toLowerCase()
  const own = leaving.get(key)
  if (!own) return true
  if (--own.removals < 1) leaving.delete(key)
  return !own.isAskedAgain
}
function isUntracking (hash) {
  const key = String(hash || '').toLowerCase()
  if (!key) return false
  const at = untrackingAt.get(key)
  if (!at) return false
  if (Date.now() - at > UNTRACK_GRACE_MS) {
    untrackingAt.delete(key)
    return false
  }
  return true
}
export const seedingTorrents = writable([])
export const completedTorrents = writable([])
/**
 * Downloads the engine could not read at this start because their folder cannot be reached (client/lib/placeState.js): not in the
 * lists above, and not removed either. AutoGrab leaves their episodes alone (statusBridge.js).
 * @type {import('simple-store-svelte').Writable<Set<string>>}
 */
export const awayTorrents = writable(new Set())

/** @type {Set<(refused: any) => void>} */
const refusedListeners = new Set()
/**
 * Hear of each download the Download Server turned down for good, so that the same release is not asked for again at the next check. One it
 * could not take for a passing reason is not told here: it waits in the downloading list and is asked for again.
 * @param {(refused: { infoHash: string, reason: string, message: string, episodes: number[], targetMediaId: number | null,
 *   targetEpisode: number | null, unattended: boolean }) => void} callback `reason`: relayServerConfig.js `relayRefusalReason`; `message`: the
 *   words the viewer is shown
 * @returns {() => void} stops it
 */
export function onRefusedDownload (callback) {
  refusedListeners.add(callback)
  return () => refusedListeners.delete(callback)
}

/**
 * The last per-episode rows the worker reported for each torrent. The worker sends rows only
 * while a torrent is staged; a completed or seeding card lists these instead of nothing.
 */
export const episodeRowMemory = createEpisodeRowMemory({
  load: () => cache.getEntry(caches.GENERAL, 'torrentEpisodeRows'),
  save: (value) => cache.setEntry(caches.GENERAL, 'torrentEpisodeRows', value)
})

/**
 * The entry/episode each torrent was staged for. Card-only: `stage()` writes no animehash
 * mapping on purpose, so without this a queued download has no entry to correct against.
 */
export const stagedTargetMemory = createStagedTargetMemory({
  load: () => cache.getEntry(caches.GENERAL, 'torrentStagedTargets'),
  save: (value) => cache.setEntry(caches.GENERAL, 'torrentStagedTargets', value)
})

/** Torrent/episode keys the episode picker already opened for by itself (once each, ever). */
export const episodePickerGate = createOnceGate({
  load: () => cache.getEntry(caches.GENERAL, 'episodePickerAutoOpened'),
  save: (value) => cache.setEntry(caches.GENERAL, 'episodePickerAutoOpened', value)
})

clipboard.addEventListener('text', ({ detail }) => {
  for (const { text } of detail) {
    if (page.value !== page.WATCH_TOGETHER && openPastedDownloadLink(text)) {
      break
    }
  }
})
if (!SUPPORTS.isAndroid) {
  clipboard.addEventListener('files', async ({ detail }) => {
    for (const file of detail) {
      if (file.name.endsWith('.torrent')) {
        media.value = { torrent: true }
        add(new Uint8Array(await file.arrayBuffer()))
      }
    }
  })
}

/**
 * Transfer speed limit in MB/s → bytes/s for WebTorrent. 0, blank or invalid means unlimited.
 * WebTorrent spells unlimited as -1; a rate of 0 is NOT unlimited — speed-limiter reads it as
 * "stop pushing chunks" and stalls the transfer outright, so never hand it a 0.
 * @param {number} mbps
 */
function speedLimit (mbps) {
  const bytes = Math.round(Number(mbps) * 1048576)
  return Number.isFinite(bytes) && bytes > 0 ? bytes : -1
}

import { releaseIndexManifest, connectedSourceTrackers } from '@/modules/seasonal/grab/releaseIndexClient.js'
import { normalizeRelayServerConfig } from '@/modules/relayServerConfig.js'

function mergedTrackers (value) {
  const base = Array.isArray(value?.trackers) ? value.trackers : []
  const extra = connectedSourceTrackers()
  if (!extra.length) return base
  const seen = new Set(base)
  return [...base, ...extra.filter((t) => !seen.has(t))]
}

/**
 * On an Android TV nothing played is kept (owner rule R528, review of 4 Dec): the engine is told to drop what was played, to
 * share nothing once done and to fetch only the episode watched, whatever the stored settings say (they are left as they are,
 * like seasonal/settings.js `hereOnly`).
 * @param {typeof settings.value} value
 */
function clientSettings (value) {
  if (SUPPORTS.isTV) value = { ...value, torrentPersist: false, seedingLimit: 1, torrentStreamedDownload: true, maxConns: Math.min(Number(value.maxConns) || 20, 20) }
  return { userID: cache.cacheID, dht: !value.torrentDHT, torrentUTP: !value.torrentUTP, torrentPeX: !value.torrentPeX, maxConns: value.maxConns, downloadLimit: speedLimit(value.torrentSpeed), uploadLimit: speedLimit(value.torrentSpeed), torrentPort: value.torrentPort || 0, dhtPort: value.dhtPort || 0, torrentPersist: value.torrentPersist, torrentStreamedDownload: value.torrentStreamedDownload, torrentPathNew: value.torrentPathNew, seasonal: { downloadPath: String(value.seasonal?.downloadPath || '').trim() }, playerPath: value.playerPath, seedingLimit: value.seedingLimit, trackers: mergedTrackers(value), torboxEnabled: value.torboxEnabled !== false, torboxApiKey: String(value.torboxApiKey || '').trim(), torboxUseUsenet: !SUPPORTS.isAndroid && !SUPPORTS.isWebOS && value.torboxUseUsenet === true, relayServer: { ...normalizeRelayServerConfig(value.relayServer), hasRawInput: Boolean(String(value?.relayServer?.url || '').trim() || String(value?.relayServer?.token || '').trim()) }, debug: get(debugStore), seasonalProofSessionId }
}

_settings = clientSettings(settings.value)

export const torrentPortReady = writable(false)

const ENGINE_NOTICE = 'torrent-engine-unavailable'
// Downloads asked for and not yet acknowledged by the engine (stageReplay.js): asked again once the engine is connected.
const stageReplay = makeStageReplay({ engineAway: () => !torrentPortReady.value, onDropped: (args) => toast.warning(droppedLine(args), { duration: 60_000 }) })

/** The engine is connected (first start, or again after a crash): its client is set up, then what it never acknowledged is asked for again. */
function afterEngineConnected () {
  setupTorrentClient()
  for (const [torrentID, search, hash, downloadPath, episodes, opts] of stageReplay.toAskAgain()) stage(torrentID, search, hash, downloadPath, episodes, { ...(opts || {}), askedAgain: true })
}
// The tries never stop (engineConnect.js): on a busy PC the engine can need a minute to come back after a crash, and giving up
// left the app without an engine although it did start. After `noticeAfter` failed tries the viewer is told once; the notice is
// taken down when the engine answers.
const engineConnect = makeEngineConnect({
  request: async () => {
    await TORRENT.portRequest(_settings)
    torrentPortReady.value = true
  },
  onFail: (error, tries) => debug(`torrent portRequest failed (try ${tries})`, error),
  onNotice: () => {
    torrentPortReady.value = false
    console.error('WebTorrent port has not connected yet; still trying')
    toast.error('Downloads are not ready yet', {
      id: ENGINE_NOTICE,
      description: 'Shiro is still starting its downloader. If this stays, restart the app.',
      duration: Infinity
    })
  },
  onUp: () => toast.dismiss(ENGINE_NOTICE)
})

/** @param {number} [noticeAfter] failed tries before the viewer is told */
function connectTorrentPort (noticeAfter = 8) {
  return engineConnect.connect(noticeAfter)
}

function handleTorrentRequest (opts) {
  ELECTRON.showAndFocus()
  const isExternalBase64 = Boolean(opts?.base64 && typeof opts?.magnet === 'string' && opts.magnet.length)
  const logOpts = isExternalBase64
    ? { ...opts, magnet: `[base64:${opts.magnet.length} chars]` }
    : (opts?.magnet instanceof Uint8Array ? { ...opts, magnet: `[uint8array:${opts.magnet.byteLength} bytes]` } : opts)
  debug(`Got torrent request for:`, JSON.stringify(logOpts))
  // A link opened outside the app asks first: magnets go through askLinkDownload; Android external .torrent intents (base64)
  // confirm via askConfirm. Desktop local .torrent files opened directly by the user are the viewer's own act (linkDownload.js).
  if (opts.outside) {
    if (isExternalBase64) {
      import('@/modules/confirmDialog.js').then(async ({ askConfirm }) => {
        const ok = await askConfirm({
          title: 'Open external media link?',
          message: 'An external app opened a media link file in Shiro. Only add files from sources you trust.',
          confirmLabel: 'Add',
          cancelLabel: 'Cancel'
        })
        if (ok) add(opts.magnet, null, null, null, true)
      }).catch((err) => debug('external torrent confirm failed', err))
      return
    }
    askLinkDownload(opts.magnet, { add: (magnet) => add(magnet), show: showLinkQuestion, details: errorDetailsOn() })
    return
  }
  // The app's own notification button, with the fingerprint it was shown for: only that very release is added (linkDownload.js).
  if (opts.own) {
    const turn = takePlayTurn()
    return void ownDownload(opts.magnet, opts.own, { trackers: mergedTrackers(settings.value) })
      .then((payload) => (payload ? !turn.isReplaced() && add(payload) : toast.error("Shiro didn't add that download", { description: 'The link in the notification is not the download it was shown for.', duration: 10_000 })))
      .catch((error) => debug('own download failed', error))
  }
  add(opts.magnet, null, null, null, opts.base64)
}

let engineStartPromise = null
let tvWindowAddRegistered = false
let tvOnRequestRegistered = false

/**
 * Start the local WebTorrent engine if it is not already started.
 * On Desktop and Android Phone this runs automatically at boot.
 * On Android TV (R528: no local downloads, often 1–2 GB RAM sticks paired to Shiro PC), it stays dormant until a local torrent stream is requested.
 */
export function ensureTorrentEngineStarted () {
  if (engineStartPromise) return engineStartPromise
  _settings = clientSettings(settings.value)
  engineStartPromise = connectTorrentPort().then(() => {
    afterEngineConnected()
    status.subscribe(value => TORRENT.updateNetwork(value))
    const syncClientSettings = (value = settings.value) => {
      const settingsVal = clientSettings(value)
      if (JSON.stringify(_settings) !== JSON.stringify(settingsVal)) {
        _settings = settingsVal
        TORRENT.updateSettings(_settings)
      }
    }
    settings.subscribe(value => syncClientSettings(value))
    releaseIndexManifest.subscribe(() => syncClientSettings(settings.value))

    if (!tvWindowAddRegistered) {
      tvWindowAddRegistered = true
      window.addEventListener('add', (event) => add(event.detail.resolvedHash, event.detail.search, event.detail.resolvedHash)) // TODO: Circular Dependency (MediaHandler.svelte)
    }
    TORRENT.onCrash(() => {
      console.error('Ooops! WebTorrent Crashed! A crash has been detected... The process has automatically been restarted.')
      toast.dismiss()
      toast.error('Downloads stopped and were started again', {
        duration: 15000
      })
      torrentPortReady.value = false
      // Reject any buffered File#done payload from the crashed worker before reconnecting.
      rotateSeasonalProofSession()
      leaving.clear() // nothing more is heard of those removals
      _settings = clientSettings(settings.value)
      // A second crash while the reconnect is still running: that run goes on (with the new settings) and sets the client up once.
      if (!engineConnect.connecting) connectTorrentPort(5).then(() => afterEngineConnected()).catch(() => {})
    })
    if (!tvOnRequestRegistered) {
      tvOnRequestRegistered = true
      TORRENT.onRequest(handleTorrentRequest)
    }

    const reuseUnchangedRows = (prevList, nextList) => {
      if (!Array.isArray(prevList) || !prevList.length) return { changed: nextList.length > 0, list: nextList }
      const prevByHash = new Map()
      for (let i = 0; i < prevList.length; i++) {
        const row = prevList[i]
        if (row?.infoHash) prevByHash.set(row.infoHash, row)
      }
      let changed = prevList.length !== nextList.length
      const merged = new Array(nextList.length)
      for (let i = 0; i < nextList.length; i++) {
        const next = nextList[i]
        const prev = next?.infoHash ? prevByHash.get(next.infoHash) : null
        if (prev && equal(prev, next)) {
          merged[i] = prev
          if (prevList[i] !== prev) changed = true
        } else {
          merged[i] = next
          changed = true
        }
      }
      return { changed, list: changed ? merged : prevList }
    }

    TORRENT.onStats(detail => {
      // Finished downloads too (the engine lists a loaded one's episodes): their rows are kept for when they are no longer loaded.
      for (const torrent of [detail.current, ...(detail.staging || []), ...(detail.seeding || [])]) {
        if (torrent?.infoHash && Array.isArray(torrent.episodes) && torrent.episodes.length) {
          episodeRowMemory.remember(torrent.infoHash, torrent.episodes, torrent.wholePackFallback)
        }
      }
      const liveStaging = (detail.staging || []).filter((torrent) => !isUntracking(torrent?.infoHash))
      const liveSeeding = (detail.seeding || []).filter((torrent) => !isUntracking(torrent?.infoHash))
      const liveCurrent = (!detail.current?.infoHash || isUntracking(detail.current.infoHash)) ? {} : { ...detail.current }
      // Skip store updates when the incoming snapshot is identical so 5s reports do not cascade across statusBridge/localDisk/decisionQueue/UI.
      if (!equal(loadedTorrent.value, liveCurrent)) {
        loadedTorrent.update(() => liveCurrent)
      }
      // A torrent resumed here moves to the downloading list at once; the worker lists it only once it has loaded it again. Until
      // then (at most RESUME_GRACE_MS) the card stays, instead of vanishing from the Library for a few seconds (owner 2026-11-09).
      const reported = new Set([...liveStaging, ...liveSeeding].map((torrent) => torrent?.infoHash))
      const now = Date.now()
      for (const [hash, at] of resumedAt) if (reported.has(hash) || now - at > RESUME_GRACE_MS) resumedAt.delete(hash)
      const waiting = stagingTorrents.value.filter((torrent) => resumedAt.has(torrent.infoHash) && !reported.has(torrent.infoHash) && !isUntracking(torrent.infoHash))
      const nextStaging = Array.from(new Map([...liveStaging, ...waiting].map(torrent => [torrent.infoHash, torrent])).values())
      const stagingDiff = reuseUnchangedRows(stagingTorrents.value, nextStaging)
      if (stagingDiff.changed) stagingTorrents.update(() => stagingDiff.list)
      const nextSeeding = Array.from(new Map(liveSeeding.map(torrent => [torrent.infoHash, torrent])).values())
      const seedingDiff = reuseUnchangedRows(seedingTorrents.value, nextSeeding)
      if (seedingDiff.changed) seedingTorrents.update(() => seedingDiff.list)
    })

    TORRENT.onFiles(_files => {
      debug(`Got files request:`, _files?.length)
      files.set(_files)
    })

    // The worker has the only authoritative `File#done` signal and manifest.  Its payload is
    // already narrowed by the independent runtime oracle; this layer only persists/reconciles
    // child mappings, never reassigns the whole swarm to whichever target completed last.
    TORRENT.onSeasonalFileMappings(detail => {
      const hash = String(detail?.infoHash || '').trim().toLowerCase()
      if (!hash) return
      const run = seasonalProofRuns.get(hash)
      if (!run || detail?.proofSessionId !== seasonalProofSessionId || detail?.proofSessionId !== run.sessionId || detail?.proofRunId !== run.runId) {
        debug(`Ignoring stale/unbound seasonal file proof for ${hash}`)
        return
      }
      replaceSeasonalFileMappings(hash, detail?.mappings, { merge: detail?.merge === true })
      // A target may become ready while the rest of its pack still downloads. Store activity
      // does not necessarily change at the same instant as this precise child proof.
      import('@/modules/seasonal/grab/statusBridge.js')
        .then(({ requestStatusBridgeSync }) => requestStatusBridgeSync?.())
        .catch(() => {})
    })

    // The engine's yes or no to `proveOnDisk`. One of an older run of this download is not this run's answer.
    TORRENT.onSeasonalDiskProof?.(detail => {
      const run = seasonalProofRuns.get(String(detail?.infoHash || '').trim().toLowerCase())
      if (!run || detail?.proofSessionId !== seasonalProofSessionId || detail?.proofRunId !== run.runId) return
      import('@/modules/seasonal/grab/statusBridge.js')
        .then(({ diskProofAnswered }) => diskProofAnswered?.(detail))
        .catch(() => {})
    })

    TORRENT.onLoaded(detail => {
      cache.setEntry(caches.GENERAL, 'loadedTorrent', detail)
      debug(`Got loaded request for torrent:`, detail?.infoHash)
      // One played from the disk or streamed (TorBox, the Download Server) is not in the engine, so nothing would list it again: its row stays.
      if (!detail?.torbox) deduplicate(detail?.infoHash)
    })

    TORRENT.onAway?.(detail => {
      debug(`Downloads whose folder cannot be reached:`, JSON.stringify(detail))
      awayTorrents.set(new Set((Array.isArray(detail) ? detail : []).map(hash => String(hash).toLowerCase())))
    })

    TORRENT.onRefused?.(detail => {
      if (!detail?.infoHash) return
      debug('The Download Server refused a download:', JSON.stringify(detail))
      stageReplay.taken(detail.infoHash)
      for (const callback of refusedListeners) {
        try { callback(detail) } catch (error) { debug('hearing of a refused download failed', error) }
      }
    })

    TORRENT.onUntrack(detail => {
      debug(`Got untrack request for torrent:`, JSON.stringify(detail))
      const h = typeof detail === 'string' ? detail : detail?.hash
      if (h) untrackingAt.delete(String(h).toLowerCase())
      if (removalReported(h)) {
        forgetSeasonalProofRun(h)
        episodeRowMemory.forget(h)
        stagedTargetMemory.forget(h)
      }
      deduplicate(h)
    })

    TORRENT.onUntrackMany?.(hashes => {
      const list = Array.isArray(hashes) ? hashes.filter(Boolean) : []
      if (!list.length) return
      debug(`Got untrack_many for ${list.length} torrent(s)`)
      for (const h of list) untrackingAt.delete(String(h).toLowerCase())
      const gone = list.filter(removalReported)
      for (const h of gone) forgetSeasonalProofRun(h)
      episodeRowMemory.forgetMany(gone)
      stagedTargetMemory.forgetMany(gone)
      deduplicateMany(list)
    })

    TORRENT.onStage(detail => {
      stageReplay.taken(detail)
      debug(`Staging torrent:`, JSON.stringify(detail))
      const torrents = cache.getEntry(caches.GENERAL, 'stagingTorrents') || []
      if (!torrents.includes(detail)) {
        cache.setEntry(caches.GENERAL, 'stagingTorrents', Array.from(new Set([...torrents, detail])))
      }
      const found = structuredClone(seedingTorrents.value.find(torrent => equalsIgnoreCase(torrent.infoHash, detail)) || completedTorrents.value.find(torrent => equalsIgnoreCase(torrent.infoHash, detail)))
      deduplicate(detail, 'seedingTorrents', 'completedTorrents')
      if (equalsIgnoreCase(loadedTorrent.value?.infoHash, detail)) loadedTorrent.update(() => ({}))
      if (found) (found.incomplete ? stagingTorrents : seedingTorrents).update(prev => [found, ...prev.filter(torrent => !equalsIgnoreCase(torrent.infoHash, detail))])
    })

    TORRENT.onSeed(detail => {
      stageReplay.taken(detail)
      debug(`Seeding torrent:`, JSON.stringify(detail))
      const torrents = cache.getEntry(caches.GENERAL, 'seedingTorrents') || []
      if (!torrents.includes(detail)) cache.setEntry(caches.GENERAL, 'seedingTorrents', Array.from(new Set([...torrents, detail])))
      deduplicate(detail, 'stagingTorrents', 'completedTorrents')
      import('@/modules/library/index.js').then(({ notifyDownloadFinished }) => notifyDownloadFinished?.()).catch(() => {})
    })

    TORRENT.onComplete(detail => {
      stageReplay.taken(detail?.infoHash)
      debug(`Completed torrent:`, JSON.stringify(detail))
      untrackingAt.delete(String(detail?.infoHash || '').toLowerCase()) // a removal can end with it still listed: it is not hidden then
      const completedHash = normalizedSeasonalProofHash(detail?.infoHash)
      // Keep a proof long enough for the exact target to transition ready, but never reuse its
      // run token for a later re-stage: the worker object is about to be removed/persisted.
      if (completedHash) terminalSeasonalProofRuns.add(completedHash)
      const torrents = cache.getEntry(caches.GENERAL, 'completedTorrents') || []
      if (!torrents.includes(detail?.infoHash)) cache.setEntry(caches.GENERAL, 'completedTorrents', Array.from(new Set([...torrents, detail.infoHash])))
      deduplicate(detail?.infoHash, 'stagingTorrents', 'seedingTorrents')
      if (equalsIgnoreCase(loadedTorrent.value?.infoHash, detail.infoHash)) loadedTorrent.update(() => ({}))
      completedTorrents.update(prev => [detail, ...prev.filter(torrent => !equalsIgnoreCase(torrent.infoHash, detail.infoHash))])
      import('@/modules/library/index.js').then(({ notifyDownloadFinished }) => notifyDownloadFinished?.()).catch(() => {})
    })

    TORRENT.onCompletedStats(detail => {
      debug('Got completed stats request')
      completedTorrents.update(torrents => {
        const byHash = new Map()
        for (const torrent of (Array.isArray(detail) ? detail : [])) {
          const key = String(torrent?.infoHash || '').toLowerCase()
          if (key) byHash.set(key, torrent)
        }
        for (const torrent of (Array.isArray(torrents) ? torrents : [])) {
          const key = String(torrent?.infoHash || '').toLowerCase()
          if (key && !byHash.has(key)) byHash.set(key, torrent)
        }
        return Array.from(byHash.values())
      })
      loadingSession.set(false)
      sweepEphemeralW2G()
    })

    TORRENT.onNotify(notify)
  }).catch(() => {
    engineStartPromise = null
  })
  return engineStartPromise
}

if (SUPPORTS.isTV) {
  tvWindowAddRegistered = true
  window.addEventListener('add', (event) => add(event.detail.resolvedHash, event.detail.search, event.detail.resolvedHash))
  tvOnRequestRegistered = true
  TORRENT.onRequest(handleTorrentRequest)
} else {
  ensureTorrentEngineStarted()
}

function isTorrentOwnedInLibrary (hash) {
  if (!hash) return false
  if (equalsIgnoreCase(loadedTorrent.value?.infoHash, hash)) return true
  for (const list of [stagingTorrents.value, seedingTorrents.value, completedTorrents.value]) {
    if (Array.isArray(list) && list.some((t) => equalsIgnoreCase(t?.infoHash, hash))) return true
  }
  for (const key of ['stagingTorrents', 'seedingTorrents', 'completedTorrents']) {
    const cached = cache.getEntry(caches.GENERAL, key)
    if (Array.isArray(cached) && cached.some((entry) => equalsIgnoreCase(typeof entry === 'string' ? entry : entry?.infoHash, hash))) return true
  }
  const cachedLoaded = cache.getEntry(caches.GENERAL, 'loadedTorrent')
  if (equalsIgnoreCase(typeof cachedLoaded === 'string' ? cachedLoaded : cachedLoaded?.infoHash, hash)) return true
  return false
}

startEphemeralW2GCleanup({
  isOwned: isTorrentOwnedInLibrary,
  isActive: (hash) => equalsIgnoreCase(loadedTorrent.value?.infoHash, hash) ||
    (Array.isArray(files.value) && files.value.some((f) => equalsIgnoreCase(f?.infoHash || f?.torrentHash, hash))),
  isReady: () => torrentPortReady.value,
  onExpire: (hash) => {
    debug('Auto-deleting expired ephemeral Watch Together download:', hash)
    // The engine says when it is gone (`onUntrack`): one that was there before, or was asked for since, stays in the lists.
    TORRENT.untrack({ hash, lobby: true })
  }
})

/**
 * Add a Watch Together host-picked magnet link as an ephemeral download:
 * starts streaming immediately with no trust prompt and deletes itself from WebTorrent
 * and disk automatically after the viewer finishes watching, unless the user already
 * owned this torrent permanently before Watch Together picked it.
 */
export async function addEphemeralW2G (magnet) {
  const link = linkedMagnet(magnet)
  if (!link) return false
  trackEphemeralW2G(link.hash)
  return add(link.magnet, null, link.hash, undefined, false, { ephemeral: true })
}

/**
 * Play a release.
 * @returns {Promise<boolean>} whether the play was handed to the engine; false when it was given up (a TV that cannot play it, the
 *   viewer said no to mobile data or closed the folder question, or something else was opened meanwhile)
 */
export async function add(torrentID, search, hash, magnet, base64 = false, { ephemeral = false } = {}) {
  if (torrentID) {
    if (SUPPORTS.isWebOS) {
      toast.info('Direct playback is not supported on this TV', {
        description: 'Pair with Shiro on your PC in Settings > Client to stream or download episodes.'
      })
      return false
    }
    const turn = takePlayTurn()
    if (!ephemeral) {
      const explicitHash = hash || (typeof torrentID === 'string' ? linkedMagnet(torrentID)?.hash : '')
      if (explicitHash) promoteEphemeralW2G(explicitHash)
    }
    const prevHash = loadedTorrent.value?.infoHash
    if (prevHash && !equalsIgnoreCase(prevHash, hash)) touchEphemeralW2G(prevHash)
    ensureTorrentEngineStarted()
    if (SUPPORTS.isAndroid && !SUPPORTS.isTV) {
      const { confirmCellularStream } = await import('@/modules/cellularGuard.js')
      if (!(await confirmCellularStream())) return false
    }
    // A play that names a link and an episode, with no file choice yet (a feed notification's click: rss.js is upstream's file
    // and calls this directly): the server's file choice is taken when the episode's list has the release (servedChoice.js).
    // A row played from the release window says so (`listed`) and is not asked about again.
    if (!base64 && typeof torrentID === 'string' && /^(https?:|magnet:)/i.test(torrentID) && search && !search.delivery && !search.listed) {
      search = withServed(search, await servedChoiceOf(search, hash))
    }
    // A download that holds a file known to be this episode (the server's proof, or the viewer's own choice for the file) plays
    // that file, and no episode number goes to the engine: read off the names, episode 7 of a show released five to a file is
    // the file named 07, which holds episodes 31 to 35 (animehash.js `provenFileHash`).
    if (search && !search.fileHash && typeof hash === 'string' && search.media?.id) {
      const fileHash = provenFileHash(hash, search.media.id, search.episode)
      if (fileHash) search = { ...search, fileHash }
    }
    // A play downloads too: the viewer is asked once where downloads go (downloadFolder.js),
    // except for ephemeral Watch Together streams which auto-delete after watching.
    if (!ephemeral && !(await askDownloadFolderOnce())) return false
    if (turn.isReplaced()) return false // nothing is waited for from here on
    debug('Adding torrent', JSON.stringify({ torrentID, search, hash, magnet }))
    if (search?.clearFiles !== false) files.set([])
    const servedSpan = search?.servedSpan || (search?.delivery?.opts?.fileIndexHints?.length === 1 ? search.delivery.opts.fileIndexHints[0]?.span : null)
    media.value = search
      ? {
          media: (search.media || media.value?.media),
          // Episode 0 is an episode; `search.episode || previous` replaced it with the last one played.
          episode: playbackEpisode(search.episode, media.value?.episode),
          // Per-episode play from the download list pins this file once files arrive —
          // episode matching alone is wrong on the whole-pack fallback, where labels lie.
          ...(search.fileHash ? { fileHash: search.fileHash } : {}),
          // The file the server proved for a release played from the search modal (torrentDelivery.js `servedPlaybackFile`).
          ...(search.servedFiles?.length ? { servedFiles: search.servedFiles } : {}),
          ...(servedSpan ? { servedSpan } : {}),
          ...(media.value?.torrent ? { torrent: true } : { feed: true })
        }
      : { torrent: true }
    if (search?.navigate !== false) page.navigateTo(page.PLAYER)
    if (hash && search?.media?.id) setHash(hash, { mediaId: search.media.id, episode: search.episode, client: true })
    if (SUPPORTS.isAndroid && !settings.value.enableExternal) document.querySelector('.content-wrapper')?.requestFullscreen?.()?.catch?.(() => {}) // may reject on auto-select torrents without user gesture.
    // What this play is for, so the worker fetches that episode's file and never the whole release (torrentSelection.js): the
    // release list's proven file when it has one, else the episode with the hints a hand-queued download gets. A row played
    // from the download list names its file itself (`fileHash`); its episode label can be wrong.
    const asked = search?.delivery?.opts || (search?.media?.format ? manualDeliveryOpts(search) : undefined)
    const episodes = stagedEpisodeList(search?.delivery?.episodes, search?.fileHash ? undefined : search?.episode)
    const fileHash = typeof search?.fileHash === 'string' && search.fileHash.trim() ? search.fileHash.trim() : undefined
    const streamHash = (equalsIgnoreCase(hash, torrentID) && torrentID) ||
      (typeof hash === 'string' && /^[a-f0-9]{40}$/i.test(hash.trim()) ? hash.trim().toLowerCase() : false)
    TORRENT.stream(torrentID, streamHash, magnet, base64, search ? { ...(asked || {}), ...filmMark(search.media), episodes, ...(fileHash ? { fileHash } : {}) } : (ephemeral ? { lobby: true } : undefined))
    return true
  }
  return false
}
/**
 * @param {string | Uint8Array} torrentID
 * @param {{ media?: object, episode?: number } | null} [search]
 * @param {string | false} [hash]
 * @param {string} [downloadPath] Optional per-stage download folder (AutoGrab seasonal path).
 * @param {number[]} [episodes] Wanted episodes. A batch downloads only these files;
 *   omit to take the whole torrent (manual adds, session restore).
 * @param {{ extrasTarget?: boolean, extrasKind?: string | null, seasonHint?: number, targetMediaId?: number, targetEpisode?: number, unattended?: boolean, askedByViewer?: boolean, fileIndexHints?: Array<{ index: number, path?: string, source?: string }> }} [opts]
 *   Prefer OVA/Special files inside a parent pack. The worker validates a provider hint
 *   against the actual manifest path before it can select anything.
 */
export async function stage(torrentID, search, hash, downloadPath, episodes, opts) {
  // An Android TV keeps nothing (owner rule R528, review of 4 Dec): it offers no downloads, and one asked for anyway is not made.
  if (SUPPORTS.isTV) {
    debug('Not downloading on a TV: episodes are only streamed there')
    return { cancelled: true }
  }
  if (torrentID) {
    const explicitHash = hash || (typeof torrentID === 'string' ? linkedMagnet(torrentID)?.hash : '')
    if (explicitHash) promoteEphemeralW2G(explicitHash)
    if (SUPPORTS.isAndroid && !SUPPORTS.isTV && !opts?.unattended && !opts?.askedAgain) {
      const { confirmCellularMedia } = await import('@/modules/cellularGuard.js')
      if (!(await confirmCellularMedia({ action: 'download' }))) return { cancelled: true }
    }
    // A download the viewer started: asked once where downloads go. Cancelling/dismissing aborts staging.
    if (!opts?.unattended && !opts?.askedAgain && !(await askDownloadFolderOnce())) return { cancelled: true }
    // One the app started: the viewer is asked as well (never over the player), and on an install that holds no download yet
    // nothing is sent until they answer. AutoGrab asks the same before it fetches anything (grab/enqueue.js); this is the last
    // door, so no path writes into the temporary folder unasked.
    else if (opts?.unattended && !opts?.askedAgain) {
      const may = automaticDownloadMay({ ownFolder: downloadPath, holdsDownloads: opts?.holdsDownloads === true || holdsADownload() })
      if (may !== 'go') askForAutomaticDownload(page)
      if (may === 'wait') return { waiting: 'download_folder' }
    }
    // Kept until the engine acknowledges it. While the engine is known to be away (starting, or restarting after a crash)
    // nothing is sent: the ask is made when it is connected (afterEngineConnected).
    stageReplay.asked([torrentID, search, hash, downloadPath, episodes, opts])
    if (!torrentPortReady.value) {
      debug('The torrent engine is away; this download is asked for when it is back')
      return { queued: true, waiting: 'engine' }
    }
    const idKind = torrentID instanceof Uint8Array
      ? `bytes:${torrentID.byteLength}`
      : (typeof torrentID === 'string' ? torrentID.slice(0, 120) : typeof torrentID)
    debug('Pre-Adding torrent', JSON.stringify({ idKind, search: !!search, hash, downloadPath: downloadPath || null }))
    // Do not mark an entire swarm as this media+episode before the worker has identified a concrete file. A season/OVA pack
    // can be staged for several targets; a root hash mapping would make the next target look already-local and keep its intent from joining.
    // Pass the known infoHash when available (a URL or magnet is not a hash).
    // Episode 0 (a prologue, an S00 special) is a wanted episode too; a missing episode is not.
    const wanted = stagedEpisodeList(episodes, search?.episode)
    const removed = hash && leaving.get(String(hash).toLowerCase())
    if (removed) removed.isAskedAgain = true
    if (hash && search?.media?.id) stagedTargetMemory.remember(hash, { mediaId: search.media.id, episode: search.episode })
    // A hand-queued release (the search modal, a torrent button) passes no delivery hints.
    // Derive them the way AutoGrab does, so a parent pack queued for an OVA/Special extracts
    // the extra rather than the TV episode with the same number. A caller that set any
    // delivery field (AutoGrab) is left exactly as it was.
    // (`unattended` says who started the download, not what to deliver: it does not count as a delivery field.)
    if (search?.media?.format && (opts == null || !Object.entries(opts).some(([key, value]) => key !== 'unattended' && key !== 'askedByViewer' && key !== 'askedAgain' && key !== 'holdsDownloads' && value !== undefined))) {
      opts = manualDeliveryOpts(search, opts)
    }
    // The index server's proven files (`source: 'index'`, torrentDelivery.js); anything else never selects a file.
    const fileIndexHints = normalizeFileIndexHints(opts?.fileIndexHints)
    const targetMediaId = Number(opts?.targetMediaId)
    const targetEpisode = Number(opts?.targetEpisode)
    const hasTargetReference = Number.isInteger(targetMediaId) && targetMediaId > 0 &&
      Number.isInteger(targetEpisode) && targetEpisode >= 0
    const seasonHint = Number(opts?.seasonHint)
    // A known infohash is essential for automatic delivery credit. Hashless URLs may still
    // download, but they cannot bind a later File#done event to this ledger row.
    const proofRun = hasTargetReference ? beginSeasonalProofRun(hash) : null
    // (Said only with an episode to tell apart by it.)
    const ofFilm = wanted.length || fileIndexHints.length ? filmMark(search?.media) : {}
    const stageOpts = opts?.extrasTarget || ofFilm.isFilm != null || fileIndexHints.length || hasTargetReference || proofRun || (Number.isFinite(seasonHint) && seasonHint > 0) || opts?.unattended === true || opts?.askedByViewer === true
      ? {
          // Who started it goes to the engine too: a request by hand lifts the viewer's earlier drop of that episode's file,
          // one the app makes by itself does not (client/core/webtorrent.js, torrentSelection.js `droppedAfterRequest`).
          // `askedByViewer`: the app hands it over with no question, and a viewer picked it all the same (on their phone).
          ...(opts?.unattended === true ? { unattended: true } : {}),
          ...(opts?.askedByViewer === true ? { askedByViewer: true } : {}),
          ...(opts?.extrasTarget ? { extrasTarget: true, ...(opts.extrasKind ? { extrasKind: opts.extrasKind } : {}) } : {}),
          ...ofFilm,
          ...(hasTargetReference ? { targetMediaId, targetEpisode } : {}),
          ...(Number.isFinite(seasonHint) && seasonHint > 0 ? { seasonHint } : {}),
          ...(proofRun ? { seasonalProofSessionId: proofRun.sessionId, seasonalProofRunId: proofRun.runId } : {}),
          ...(fileIndexHints.length ? { fileIndexHints } : {})
        }
      : undefined
    TORRENT.stage(
      torrentID,
      hash || false,
      downloadPath || undefined,
      wanted.length ? wanted : undefined,
      stageOpts
    )
    if (hash) showAsDownloading(hash)
    return { queued: true }
  }
}

/** Whether the app holds a download of any kind, in any of its lists (downloadFolder.js `automaticDownloadMay`). */
export function holdsADownload () {
  return !!(loadedTorrent.value?.infoHash || stagingTorrents.value?.length || seedingTorrents.value?.length || completedTorrents.value?.length)
}

/** A finished or seeding card joins the downloading list at once, before the worker lists it there (`resumedAt`, `onStats`). */
function showAsDownloading (hash) {
  const existingTorrent = seedingTorrents.value.find(torrent => equalsIgnoreCase(torrent.infoHash, hash)) || completedTorrents.value.find(torrent => equalsIgnoreCase(torrent.infoHash, hash))
  if (!existingTorrent) return
  resumedAt.set(hash, Date.now())
  stagingTorrents.update(list => [...list, existingTorrent])
  seedingTorrents.update(torrents => torrents.filter(torrent => !equalsIgnoreCase(torrent.infoHash, hash)))
  completedTorrents.update(torrents => torrents.filter(torrent => !equalsIgnoreCase(torrent.infoHash, hash)))
}
export async function unload(torrent, hash, force = false) {
  if (torrent) {
    debug('Unloading torrent', JSON.stringify({ torrent, hash }))
    TORRENT.unload({ torrent, hash })
  } else if (force) {
    files.value = []
    media.value = { ...media.value, display: true } // set display to true to allow the 'Last Watched' button to remain on the SideBar.
    TORRENT.unload(null) // this will not override the cached loadedTorrent, we rely on users to enable disableStartupTorrent if they don't want to load the previous torrent when the app starts.
  }
}
/**
 * Remove a torrent from Shiro's lists.
 * @param {string} hash
 * @param {{ destroyStore?: boolean, onlyOwn?: boolean }} [opts] `destroyStore: false` keeps downloaded files on disk. `onlyOwn`: the app
 *   removes it by itself, so only the files the download made are deleted, none that was there before or that another download holds.
 */
export async function untrack(hash, opts = {}) {
  if (hash) {
    const destroyStore = opts.destroyStore !== false
    debug('Untracking torrent', hash, { destroyStore })
    // The command is asynchronous across the MessagePort. Invalidate before posting it so a
    // buffered old File#done mapping cannot land in the gap before `onUntrack` returns.
    untrackingAt.set(String(hash).toLowerCase(), Date.now())
    noteRemoval(hash)
    forgetSeasonalProofRun(hash)
    episodeRowMemory.forget(hash)
    stagedTargetMemory.forget(hash)
    if (equalsIgnoreCase(loadedTorrent.value?.infoHash, hash)) {
      files.value = []
      media.value = { ...media.value, display: true } // set display to true to allow the 'Last Watched' button to remain on the SideBar.
      loadedTorrent.update(() => ({}))
    }
    deduplicate(hash)
    TORRENT.untrack(destroyStore ? (opts.onlyOwn === true ? { hash, onlyOwn: true } : hash) : { hash, destroyStore: false })
  }
}

/**
 * Remove many torrents in a single batched worker operation and a single UI/cache update pass.
 * @param {string[]} hashes
 * @param {{ destroyStore?: boolean }} [opts] `destroyStore: false` keeps downloaded files on disk.
 */
export async function untrackMany (hashes = [], opts = {}) {
  const unique = [...new Set((Array.isArray(hashes) ? hashes : []).filter((h) => typeof h === 'string' && h))]
  if (!unique.length) return
  if (unique.length === 1) return untrack(unique[0], opts)
  const destroyStore = opts.destroyStore !== false
  debug(`Untracking ${unique.length} torrents`, { destroyStore })
  const now = Date.now()
  let clearedLoaded = false
  for (const hash of unique) {
    untrackingAt.set(hash.toLowerCase(), now)
    noteRemoval(hash)
    forgetSeasonalProofRun(hash)
    if (!clearedLoaded && equalsIgnoreCase(loadedTorrent.value?.infoHash, hash)) {
      clearedLoaded = true
      files.value = []
      media.value = { ...media.value, display: true }
      loadedTorrent.update(() => ({}))
    }
  }
  episodeRowMemory.forgetMany(unique)
  stagedTargetMemory.forgetMany(unique)
  deduplicateMany(unique)
  if (typeof TORRENT.untrackMany === 'function') {
    TORRENT.untrackMany({ hashes: unique, destroyStore })
  } else {
    for (const hash of unique) TORRENT.untrack(destroyStore ? hash : { hash, destroyStore: false })
  }
}

/** Pause a download where it is: it keeps its place in its list, and fetches and shares nothing until it is resumed. */
export async function pause(hash) {
  if (hash) {
    debug('Pausing torrent', hash)
    TORRENT.pause(hash)
  }
}

/**
 * Resume a paused download, or load one from the finished list again (to finish it, or to share it).
 * @param {string} hash
 */
export function resume (hash) {
  if (!hash) return
  debug('Resuming torrent', hash)
  promoteEphemeralW2G(hash)
  TORRENT.resume(hash)
  // A paused download is already in its list; one from the finished list is loaded again by the worker.
  if (completedTorrents.value.some(torrent => equalsIgnoreCase(torrent.infoHash, hash))) showAsDownloading(hash)
}

/**
 * Set download priority for an active torrent.
 * @param {string} hash
 * @param {'high' | 'normal' | 'low'} priority
 */
export function setDownloadPriority (hash, priority) {
  if (!hash || !['high', 'normal', 'low'].includes(priority)) return
  debug('Setting download priority', hash, priority)
  TORRENT.setPriority(hash, priority)
}

/**
 * Stop fetching one episode out of a pack.
 *
 * Deselects that file and forgets it was wanted; anything already on disk stays. When it was
 * the last wanted file the torrent is untracked, keeping its files — see the worker's
 * `drop_episode`, which is where the two halves of "remove" are kept apart.
 *
 * @param {string} hash
 * @param {number} index file index within the torrent
 */
export function dropEpisode(hash, index) {
  if (!hash || !Number.isFinite(Number(index))) return
  debug('Dropping episode file', hash, index)
  TORRENT.dropEpisode(hash, Number(index))
}

/**
 * Drop specific disk file paths that were already deleted (e.g. by Smart Storage Cleanup)
 * from a torrent's wanted selection and TorBox/Relay kept metadata so it never re-downloads them.
 * @param {string} hash
 * @param {string[]} paths
 */
export function dropDeletedPaths (hash, paths) {
  const list = Array.isArray(paths) ? paths.filter((p) => typeof p === 'string' && p) : []
  if (!hash || !list.length) return
  debug('Dropping deleted paths from torrent', hash, list.length)
  TORRENT.dropPaths?.(hash, list)
}

/**
 * Bring one more file of a download's release in (a subtitle pack, a booklet, another episode), or leave a brought-in file out
 * again. By default a download holds only its episode and the subtitle, font and audio files that belong to it; the Downloads
 * list shows the rest (`otherFiles` on a download row). A blocked file is never brought in; leaving out deletes nothing.
 * @param {string} hash info hash of the torrent
 * @param {number} index file index within the torrent
 * @param {boolean} [confirmed] the viewer said yes to an archive (a row reported as `state: 'ask'`); without it such a file is not brought in
 */
export function bringFile (hash, index, confirmed = false) {
  if (!hash || !Number.isInteger(Number(index))) return
  debug('Bringing a file in', hash, index)
  promoteEphemeralW2G(hash)
  TORRENT.bringFile(hash, Number(index), confirmed === true)
}

/** @param {string} hash @param {number} index */
export function leaveFile (hash, index) {
  if (!hash || !Number.isInteger(Number(index))) return
  debug('Leaving a file out', hash, index)
  TORRENT.leaveFile(hash, Number(index))
}

export async function complete(hash) {
  if (hash) {
    debug('Stopping Seeding torrent', hash)
    TORRENT.complete(hash)
  }
}
export async function reannounce(hash) {
  if (hash) {
    debug('Requesting reannounce for torrent', hash)
    TORRENT.reannounce(hash)
  }
}

function deduplicate(hash, ..._caches) {
  if (!hash) return
  deduplicateMany([hash], ..._caches)
}

function deduplicateMany (hashes, ..._caches) {
  const drop = new Set((Array.isArray(hashes) ? hashes : []).filter(Boolean).map((h) => String(h).toLowerCase()))
  if (!drop.size) return
  const cacheList = _caches.length ? _caches : ['stagingTorrents', 'seedingTorrents', 'completedTorrents']
  for (const cacheName of cacheList) {
    const list = cache.getEntry(caches.GENERAL, cacheName) || []
    const filtered = list.filter((h) => !drop.has(String(h || '').toLowerCase()))
    if (filtered.length !== list.length) {
      debug(`Removed ${list.length - filtered.length} torrent(s) from: ${cacheName}`)
      cache.setEntry(caches.GENERAL, cacheName, filtered)
    }
  }
  const keep = (arr) => {
    const next = arr.filter((torrent) => !drop.has(String(torrent?.infoHash || '').toLowerCase()))
    return next.length === arr.length ? arr : next
  }
  if (_caches.includes('stagingTorrents') || !_caches.length) stagingTorrents.update(keep)
  if (_caches.includes('seedingTorrents') || !_caches.length) seedingTorrents.update(keep)
  if (_caches.includes('completedTorrents') || !_caches.length) completedTorrents.update(keep)
}

function setupTorrentClient() {
  loadingSession.set(true)
  loadedTorrent.value = {}
  stagingTorrents.value = []
  seedingTorrents.value = []
  completedTorrents.value = []
  awayTorrents.value = new Set()
  // A TV keeps nothing (R528): it never brings back the last session's downloads, whatever the hidden switch says (review of 4 Dec).
  if (!settings.value.disableStartupTorrent && !SUPPORTS.isTV) TORRENT.restoreSession(cache.getEntry(caches.GENERAL, 'stagingTorrents').filter(Boolean), cache.getEntry(caches.GENERAL, 'seedingTorrents').filter(Boolean), cache.getEntry(caches.GENERAL, 'completedTorrents').filter(Boolean), cache.getEntry(caches.GENERAL, 'loadedTorrent'))
  else {
    debug(`Unloading torrent(s) from previous session`)
    // With nothing to unload the engine would take it for "the player was closed", and give up a play asked for before it was ready.
    const last = cache.getEntry(caches.GENERAL, 'loadedTorrent')
    if (last) TORRENT.unload(last)
    const unloadedCompleted = Array.from(new Set([...(cache.getEntry(caches.GENERAL, 'completedTorrents') || []), ...(cache.getEntry(caches.GENERAL, 'seedingTorrents') || []), ...(cache.getEntry(caches.GENERAL, 'stagingTorrents') || [])])).filter(Boolean)
    cache.setEntry(caches.GENERAL, 'loadedTorrent', {})
    cache.setEntry(caches.GENERAL, 'completedTorrents', unloadedCompleted)
    cache.setEntry(caches.GENERAL, 'stagingTorrents', [])
    cache.setEntry(caches.GENERAL, 'seedingTorrents', [])
    TORRENT.restoreSession(null, null, unloadedCompleted)
  }
}

function notify(type, detail) {
  debug(`${capitalize(type)}:`, detail.message || JSON.stringify(detail))
  for (const exclude of excludedToastMessages) {
    if ((detail.message || detail)?.toLowerCase()?.includes(exclude)) return
  }
  const { title, description } = plainTorrentNotice(type, '' + (detail.message || detail))
  // The engine's own text, for "Show error details" (errorDetails.js): shown under the plain line when it was reworded.
  const raw = '' + (detail.message || detail)
  if (type === 'warn') toast.warning(title, { description, raw })
  else if (type === 'error') toast.error(title, { description, raw })
  else toast.message(title, { description })
}