/**
 * Downloads by way of the viewer's Download Server: asked for, waited for, fetched, and played before they are here.
 * A part of the engine (../webtorrent.js): `this` is the whole of it.
 */
import { fileHashFor, isUnsafeNetworkUrl } from '@client/lib/util.js'
import { videoRx } from '@/modules/util.js'
import { describeEpisodeFiles } from '@/modules/anime/episodeFiles.js'
import { normalizeFileIndexHints, normalizeSeasonalTargetReference, servedHintIndexes, saidOfFilm, isSameWork } from '@/modules/torrentDelivery.js'
import { playableTest } from '@/modules/anime/videoFiles.js'
import { wantedFiles, episodeCompanions, sideFileOwners, bringInAnswer } from '@/modules/torrentSelection.js'
import { dangerousTorrentFileIndexes } from '@/modules/torrentSafety.js'
import { RemoteHttpFile } from '@client/lib/localFileServer.js'
import { torboxWritePlaces } from '@client/lib/torbox.js'
import { StageFiles, isPassingFailure } from '@client/lib/serverStage.js'
import { normalizeRelayServerConfig, plainRelayError, relayRefusalReason } from '@/modules/relayServerConfig.js'
import { normalizeTorrentInfoHash } from '@/modules/seasonal/grab/torrentPayload.js'
import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import { diskPath } from '@client/lib/torrentFiles.js'
import bencode from 'bencode'
import Debug from 'debug'
import { stageEpisodes, seasonalDeliveryIntent, playRequest, magnetFor, isPrivateLink, nameFor, cacheText, givesWayTo, wantsOf, isByViewer } from './requests.js'

const debug = Debug('torrent:worker')

/** A request that failed so never left this computer: the Download Server took on nothing. */
const NOT_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT'])

/** The row of a release that waits for the Download Server, or for the viewer. @param {string} infoHash @param {any} about @param {number} [size] */
function waitingRow (infoHash, about, size = 0) {
  return {
    infoHash,
    name: about?.name || infoHash,
    size,
    staging: true,
    relay: true,
    waiting: true,
    priority: 'normal',
    priorityPaused: false,
    numSeeders: 0,
    totalSeeders: 0,
    numLeechers: 0,
    totalLeechers: 0,
    numPeers: 0,
    downloadSpeed: 0,
    uploadSpeed: 0,
    magnetURI: about?.magnetURI || '',
    addedAt: about?.addedAt || 0,
    date: new Date(about?.addedAt || Date.now()).toUTCString(),
    ratio: 0,
    progress: 0,
    episodes: [],
    activePaths: [],
    incompletePaths: [],
    otherFiles: []
  }
}

/** @template {new (...args: any[]) => any} T @param {T} Base */
export const withDownloadServer = (Base) => class extends Base {
  /**
   * Whether a Download Server is enabled and configured.
   */
  _relayReady () {
    const cfg = normalizeRelayServerConfig(this.settings?.relayServer)
    return Boolean(cfg.enabled && this.relayServer?.isConfigured?.())
  }

  /**
   * Whether failed/unsupported relay requests are allowed to fall back to local P2P WebTorrent.
   */
  _relayFallbackP2p () {
    return normalizeRelayServerConfig(this.settings?.relayServer).fallbackP2p === true
  }

  /**
   * Whether the viewer enabled Download Server with regular-download fallback off and entered
   * an unreadable or incomplete server address/pass (so direct P2P must be blocked instead of silently used).
   */
  _relayBlocksDirect () {
    const raw = this.settings?.relayServer
    if (!raw || typeof raw !== 'object' || !raw.enabled) return false
    if (this._relayFallbackP2p()) return false
    return Boolean(raw.hasRawInput || String(raw.url || '').trim() || String(raw.token || '').trim())
  }

  /**
   * Whether direct P2P torrent activity is disallowed because Download Server is active with fallback off.
   */
  _relayDisallowsDirectP2p () {
    return (this._relayReady() || this._relayBlocksDirect()) && !this._relayFallbackP2p()
  }

  /**
   * In server-only mode a link to a torrent file is not opened here: the Download Server gets the link itself. '' for anything else.
   * One into the viewer's own network is refused, as it is where links are opened here.
   * @param {any} torrentID
   */
  _relayOnlyLink (torrentID) {
    const link = typeof torrentID === 'string' ? torrentID.trim() : ''
    if (!/^https?:\/\//i.test(link) || !this._relayDisallowsDirectP2p()) return ''
    if (isUnsafeNetworkUrl(link)) throw new Error('Refused torrent URL targeting a private or invalid host')
    return link
  }

  /**
   * Build the payload to submit to a relay server (`/inspect` or `/add`).
   * @param {any} torrentID
   * @param {string} hash
   */
  _relaySourcePayload (torrentID, hash) {
    if (torrentID instanceof Uint8Array && torrentID.byteLength) {
      return { torrentBase64: Buffer.from(torrentID).toString('base64') }
    }
    if (typeof torrentID === 'string' && /^magnet:/i.test(torrentID)) {
      return { magnet: torrentID }
    }
    if (typeof torrentID === 'string' && /^https?:\/\//i.test(torrentID.trim())) {
      return { torrentUrl: torrentID.trim() }
    }
    const cleanHash = String(hash || '').trim().toLowerCase()
    return cleanHash ? { magnet: `magnet:?xt=urn:btih:${cleanHash}` } : {}
  }

  /**
   * Extract a local file list from raw `.torrent` bytes when available, avoiding an extra `/inspect` roundtrip.
   * @param {any} torrentID
   * @returns {Array<{ rel: string, path: string, name: string, size: number, length: number }>}
   */
  _relayLocalTorrentFiles (torrentID) {
    if (!(torrentID instanceof Uint8Array) || !torrentID.byteLength) return []
    try {
      const decoded = bencode.decode(torrentID)
      const info = decoded?.info
      if (!info) return []
      const rootName = cacheText(info['name.utf-8'] || info.name) || ''
      if (Array.isArray(info.files) && info.files.length) {
        return info.files.map((f) => {
          const parts = (f['path.utf-8'] || f.path || []).map(cacheText).filter(Boolean)
          const rel = (rootName ? [rootName, ...parts] : parts).join('/')
          const size = Math.max(0, Math.floor(Number(f.length) || 0))
          return { rel, path: rel, name: parts.at(-1) || rel, size, length: size }
        }).filter((f) => f.rel)
      }
      if (rootName) {
        const size = Math.max(0, Math.floor(Number(info.length) || 0))
        return [{ rel: rootName, path: rootName, name: rootName, size, length: size }]
      }
    } catch {}
    return []
  }

  /**
   * Compute `selectedFiles` relative paths for a multi-file pack so the relay server only fetches
   * the requested episode(s) and matching subtitle/font companions instead of a whole season batch.
   * @param {Array<{ rel?: string, path?: string, name?: string, size?: number, length?: number }>} files
   * @param {any} intent
   * @returns {{ all: boolean, files: string[] | undefined } | { isNone: true } | null} null: nothing can be said of it (no list, one video); `isNone`:
   *   several videos, and none of them is what was asked for
   */
  _relayPackSelection (files, intent) {
    if (!Array.isArray(files) || files.length <= 1 || !intent) return null
    const unsafeIndexes = new Set(dangerousTorrentFileIndexes(files))
    const normalized = files.map((f) => ({
      name: f.name || basename(f.path || f.rel || ''),
      path: f.path || f.rel || f.name || '',
      length: Math.max(0, Number(f.size ?? f.length) || 0)
    }))
    const selection = wantedFiles(normalized, { intents: [intent] })
    const videos = new Set([...selection.wanted].filter((idx) => !unsafeIndexes.has(idx)))
    if (!videos.size) return selection.wholePackFallback && !intent.fileIndexHints?.length ? { isNone: true } : null
    const companions = episodeCompanions(normalized, videos)
    const chosen = new Set([...videos, ...[...companions].filter((idx) => !unsafeIndexes.has(idx))])
    if (!chosen.size) return null
    if (chosen.size >= files.length) return { all: true, files: undefined }
    const relPaths = [...chosen]
      .sort((a, b) => a - b)
      .map((idx) => String(files[idx].rel || files[idx].path || '').replace(/^\/+/, ''))
      .filter(Boolean)
    return relPaths.length ? { all: false, files: relPaths } : null
  }

  /**
   * When the Download Server returns only the requested subset of files from a multi-file pack,
   * remap served `fileIndexHints` (which carry full-torrent indices) onto the subset indices by
   * exact normalized path so `wantedFiles()` and `servedTargetFileMappings()` remain valid, while
   * keeping `indexToOrig` so seasonal proof still records the original manifest `fileIndex`.
   * @param {any} intent
   * @param {Array<{ name?: string, path?: string, rel?: string }>} subsetFiles
   * @param {Array<{ name?: string, path?: string, rel?: string }>} fullManifestFiles
   * @param {boolean} isSubsetRequest
   * @returns {{ intent: any, indexToOrig: Map<number, number> | null }}
   */
  _remapRelayIntentForSubset (intent, subsetFiles, fullManifestFiles, isSubsetRequest) {
    if (!intent?.fileIndexHints?.length) return { intent, indexToOrig: null }
    const hints = normalizeFileIndexHints(intent.fileIndexHints)
    if (!hints.length) return { intent, indexToOrig: null }
    if (servedHintIndexes(subsetFiles, hints).status === 'used') return { intent, indexToOrig: null }
    if (!isSubsetRequest && !(Array.isArray(fullManifestFiles) && fullManifestFiles.length > subsetFiles.length)) {
      return { intent, indexToOrig: null }
    }
    if (Array.isArray(fullManifestFiles) && fullManifestFiles.length) {
      const normalizedFull = fullManifestFiles.map((f) => ({
        name: f.name || basename(f.path || f.rel || ''),
        path: f.path || f.rel || f.name || ''
      }))
      if (servedHintIndexes(normalizedFull, hints).status !== 'used') {
        return { intent, indexToOrig: null }
      }
    }
    const norm = (p) => String(p || '').replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase()
    /** @type {Map<string, number[]>} */
    const byPath = new Map()
    subsetFiles.forEach((f, idx) => {
      const key = norm(f.path || f.rel || f.name || '')
      if (!key) return
      const arr = byPath.get(key) || []
      arr.push(idx)
      byPath.set(key, arr)
    })
    const indexToOrig = new Map()
    const remappedHints = []
    for (const hint of hints) {
      const key = norm(hint.path)
      const matches = key ? byPath.get(key) : null
      if (!matches || matches.length !== 1) return { intent, indexToOrig: null }
      const subIdx = matches[0]
      const file = subsetFiles[subIdx]
      if (!videoRx.test(file?.path || file?.rel || file?.name || '')) return { intent, indexToOrig: null }
      indexToOrig.set(subIdx, hint.index)
      remappedHints.push({ ...hint, index: subIdx })
    }
    return { intent: { ...intent, fileIndexHints: remappedHints }, indexToOrig }
  }

  /**
   * Stream directly from the configured Download Server
   * over HTTP Range -> `RemoteHttpFile` -> `LocalFileServer` -> `libmpv` / `mpv-android`.
   * Returns `true` when the relay handled (or intentionally blocked P2P for) the request.
   */
  async tryOpenRelayStream (torrentID, infoHash, isPrivate, cache, asked, opts = {}) {
    if (this.destroyed) return false
    const ready = this._relayReady()
    if (!ready && !this._relayBlocksDirect()) return false
    const hash = String(infoHash || '').toLowerCase()
    const targetFileHash = typeof asked?.fileHash === 'string' && asked.fileHash.trim() ? asked.fileHash.trim() : null
    if (hash && await this._hasLocalCopy(hash, cache, playRequest(asked?.episodes, asked), targetFileHash)) return false
    const isKnownPrivate = isPrivate || isPrivateLink(torrentID) || await this._isKnownPrivate(hash, cache)
    if (opts?.openSeq != null && this._localOpenSeq !== opts.openSeq) return true
    if (!ready) {
      this.dispatchError('Download server: Check your download server address and access pass in Settings.')
      return true
    }

    if (isKnownPrivate) {
      if (this._relayFallbackP2p()) return false
      this.dispatchError('Download server: Private releases are not supported with this pass. Turn on regular downloads on error in Settings to get them directly.')
      return true
    }

    const relay = this.relayServer.clone()
    const openSeq = opts?.openSeq ?? (this._localOpenSeq = (this._localOpenSeq || 0) + 1)
    const ac = new AbortController()
    const isStale = () => this.destroyed || this._localOpenSeq !== openSeq
    const pollStale = setInterval(() => { if (isStale()) ac.abort(new Error('Replaced')) }, 400)
    pollStale.unref?.()
    let infoNoticeTimer = null

    try {
      const source = this._relaySourcePayload(torrentID, hash)
      if (!source.magnet && !source.torrentBase64 && !source.torrentUrl) return false

      const intent = playRequest(asked?.episodes, asked)
      let selectedFiles
      if (intent || targetFileHash) {
        let candidateFiles = this._relayLocalTorrentFiles(torrentID)
        if (!candidateFiles.length && hash) {
          const keptInfo = await this.torboxKept.toPlay(hash).catch(() => null)
          if (keptInfo?.all?.length) candidateFiles = keptInfo.all
        }
        if (!candidateFiles.length) {
          const inspected = await relay.inspectSource({ ...source, signal: ac.signal }).catch(() => null)
          if (inspected?.files?.length) candidateFiles = inspected.files
        }
        if (intent) {
          const packSel = candidateFiles.length > 1 ? this._relayPackSelection(candidateFiles, intent) : null
          if (packSel?.isNone && hash) {
            if (isStale()) return true
            this._offerChoice(hash, [torrentID, hash, isPrivate, cache, undefined, asked?.episodes, undefined], { about: { name: nameFor(torrentID) || cache?.name || hash, magnetURI: magnetFor(torrentID, hash), addedAt: Date.now() }, files: candidateFiles })
            this.dispatchError('Shiro could not tell which video of this release you asked for. Find it in Downloads and choose "Download this file too".')
            return true
          }
          if (packSel && !packSel.isNone) {
            selectedFiles = packSel.all ? undefined : packSel.files
          } else if (intent.fileIndexHints?.length) {
            const hintPaths = intent.fileIndexHints.map((h) => String(h.path || '').replace(/^\/+/, '')).filter(Boolean)
            if (hintPaths.length) selectedFiles = hintPaths
          }
        } else if (targetFileHash && candidateFiles.length > 1 && hash) {
          const unsafeIndexes = new Set(dangerousTorrentFileIndexes(candidateFiles))
          const normalized = candidateFiles.map((f) => ({
            name: f.name || basename(f.path || f.rel || ''),
            path: f.path || f.rel || f.name || '',
            length: Math.max(0, Number(f.size ?? f.length) || 0)
          }))
          const hitIdx = normalized.findIndex((f, idx) => !unsafeIndexes.has(idx) && fileHashFor(hash, f.name, f.length) === targetFileHash)
          if (hitIdx >= 0) {
            const companions = episodeCompanions(normalized, new Set([hitIdx]))
            const chosen = new Set([hitIdx, ...[...companions].filter((idx) => !unsafeIndexes.has(idx))])
            if (chosen.size < candidateFiles.length) {
              const relPaths = [...chosen]
                .sort((a, b) => a - b)
                .map((idx) => String(candidateFiles[idx].rel || candidateFiles[idx].path || '').replace(/^\/+/, ''))
                .filter(Boolean)
              if (relPaths.length) selectedFiles = relPaths
            }
          }
        }
      }
      if (isStale()) return true

      infoNoticeTimer = setTimeout(() => {
        if (!isStale()) this.dispatch('info', 'Preparing episode on download server...')
      }, 1_500)
      infoNoticeTimer.unref?.()

      const added = await relay.addJob({ ...source, selectedFiles, signal: ac.signal })
      if (isStale()) return true
      if (!added.ok || !added.job?.shareToken) {
        if (this._relayFallbackP2p()) return false
        this.dispatchError(`Download server: ${plainRelayError(added.error || 'Could not start transfer')}`)
        return true
      }

      const job = await relay.waitForJobReady(added.job.shareToken, {
        timeoutMs: 3 * 60_000,
        pollIntervalMs: 1_500,
        signal: ac.signal,
        isReady: (j) => {
          const fl = Array.isArray(j?.files) ? j.files : []
          if (!fl.length) return false
          const unsafe = new Set(dangerousTorrentFileIndexes(fl))
          const isPlayable = playableTest(fl)
          const safeVideos = fl.filter((f, idx) => !unsafe.has(idx) && isPlayable(f))
          const readyVideos = safeVideos.filter((f) => f.ready)
          if (!readyVideos.length) return false
          if (selectedFiles?.length) return fl.every((f) => f.ready)
          const safeSubs = fl.filter((f, idx) => !unsafe.has(idx) && /\.(ass|ssa|srt|vtt)$/i.test(f.path || f.name || ''))
          if (!intent) return j?.state === 'ready' || (readyVideos.length >= safeVideos.length && safeSubs.every((f) => f.ready))
          const mapped = fl.map((f) => ({ name: f.name, path: f.path, length: f.size }))
          const sel = wantedFiles(mapped, { intents: [intent] })
          if (sel.wanted.size > 0) {
            const companions = episodeCompanions(mapped, sel.wanted)
            const needed = new Set([...sel.wanted, ...companions])
            return [...needed].every((idx) => unsafe.has(idx) || fl[idx]?.ready)
          }
          return j?.state === 'ready' || (readyVideos.length >= safeVideos.length && safeSubs.every((f) => f.ready))
        }
      })
      if (isStale()) return true

      const unsafeIndexes = new Set(dangerousTorrentFileIndexes(job.files || []))
      const MAX_REMOTE_SUB_BYTES = 25 * 1024 * 1024
      const TEXT_SUB_RX = /\.(ass|ssa|srt|vtt)$/i
      const isPlayable = playableTest(job.files)
      const owners = sideFileOwners(job.files)
      const videoEntries = (job.files || [])
        .map((f, index) => ({ f, index }))
        .filter(({ f, index }) => !unsafeIndexes.has(index) && f.ready && isPlayable(f))
      if (!videoEntries.length) {
        if (this._relayFallbackP2p()) return false
        this.dispatchError('Download server: The server finished, but no playable video file was found.')
        return true
      }
      const subEntries = (job.files || [])
        .map((f, index) => ({ f, index }))
        .filter(({ f, index }) => !unsafeIndexes.has(index) && f.ready && TEXT_SUB_RX.test(f.path || f.name || '') && (Number(f.size) || 0) <= MAX_REMOTE_SUB_BYTES)

      if (this.currentFile) {
        this.currentFile.removeAllListeners('stream')
        this.currentFile.removeAllListeners('iterator')
      }
      const currentTorrent = this.torrents.find((t) => t.current)
      if (currentTorrent) {
        await this.saveTorrent(currentTorrent)
        if (isStale()) return true
        const prevCache = await this.torrentCache.get(currentTorrent.infoHash)
        const seedingLimit = this.effectiveSeedingLimit()
        if (this.keepsFiles(currentTorrent) || (seedingLimit > 1 && (this.torrents.filter(_t => (_t.seeding || _t.staging) && !_t.destroyed)?.length + 1 < seedingLimit))) {
          await this._leavePlayer(currentTorrent, prevCache)
        } else {
          currentTorrent._removal = true
          await this.discardTorrent(currentTorrent)
        }
        this.applySelectionAll()
      }
      if (isStale()) return true

      this._clearLocalOrDirectFile()

      const opaqueFallbackHash = createHash('sha256').update(String(added.job.shareToken)).digest('hex').slice(0, 40)
      const effectiveHash = hash || String(job.hash || '').toLowerCase() || opaqueFallbackHash
      const remoteFiles = videoEntries.map(({ f }) => {
        const fileHash = fileHashFor(effectiveHash, f.name, f.size)
        return new RemoteHttpFile({
          name: f.name,
          path: f.path,
          size: f.size,
          infoHash: effectiveHash,
          fileHash,
          torrentName: job.name || effectiveHash,
          resolveUrl: async () => relay.fileDownloadUrl(job, f),
          fetchImpl: relay.fetch
        })
      })
      const urls = await this.localFileServer.exposeMany(remoteFiles)
      if (isStale()) return true

      const fileMap = new Map()
      const dispatched = remoteFiles.map((rf, i) => {
        const url = urls[i]
        const { path } = videoEntries[i].f
        const matchedSubs = subEntries
          .filter(({ index }) => owners.get(index)?.has(videoEntries[i].index))
          .map(({ f }) => ({
            name: f.name || basename(f.path || ''),
            load: async () => {
              const dlUrl = relay.fileDownloadUrl(job, f)
              if (!dlUrl) return null
              const res = await relay.fetch(dlUrl, {
                method: 'GET',
                maxBytes: MAX_REMOTE_SUB_BYTES,
                signal: AbortSignal.timeout(20_000)
              })
              if (!res?.ok) return null
              const contentLen = Number(res.headers?.get?.('content-length') || 0)
              if (Number.isFinite(contentLen) && contentLen > MAX_REMOTE_SUB_BYTES) {
                try { await res.body?.cancel?.() } catch {}
                return null
              }
              if (res.body && typeof res.body.getReader === 'function') {
                const reader = res.body.getReader()
                const chunks = []
                let total = 0
                while (true) {
                  const { done, value } = await reader.read()
                  if (done) break
                  if (!value?.byteLength) continue
                  total += value.byteLength
                  if (total > MAX_REMOTE_SUB_BYTES) {
                    try { await reader.cancel() } catch {}
                    return null
                  }
                  chunks.push(value)
                }
                const out = new Uint8Array(total)
                let offset = 0
                for (const chunk of chunks) {
                  out.set(chunk, offset)
                  offset += chunk.byteLength
                }
                return out
              }
              const buf = new Uint8Array(await res.arrayBuffer())
              return buf.byteLength <= MAX_REMOTE_SUB_BYTES ? buf : null
            }
          }))
        fileMap.set(path, { file: rf, url, remoteSubtitles: matchedSubs })
        return {
          torboxStream: true,
          relayStream: true,
          infoHash: rf.infoHash,
          fileHash: rf.fileHash,
          torrent_name: job.name || effectiveHash,
          name: rf.name,
          path,
          size: rf.size,
          length: rf.size,
          type: rf.type,
          url
        }
      })

      this.currentTorboxFiles = fileMap
      this.currentTorboxMeta = { infoHash: effectiveHash, name: job.name || effectiveHash, size: job.sizeBytes || 0, itemId: added.job.id || opaqueFallbackHash }
      this.currentFile = remoteFiles[0]
      this.currentLocalUrl = urls[0] || ''
      debug(`Relay server stream ready for ${effectiveHash} (${dispatched.length} video file(s))`)
      this.dispatch('loaded', { infoHash: effectiveHash, name: job.name || effectiveHash, torbox: true, relay: true })
      this.reportSoon()
      this.dispatch('files', dispatched)
      return true
    } catch (err) {
      if (isStale()) return true
      debug(`Relay server stream failed for ${hash}:`, err?.message || err)
      if (this._relayFallbackP2p()) return false
      this.dispatchError(`Download server: ${plainRelayError(err)}`)
      return true
    } finally {
      clearInterval(pollStale)
      if (infoNoticeTimer) clearTimeout(infoNoticeTimer)
    }
  }

  /**
   * Download via configured Download Server
   * instead of local P2P transfers. Uses server-side fetching + parallel HTTP Range download
   * to disk with full safety, no-overwrite, `torboxKept`, and seasonal disk proof support.
   */
  async tryStageRelayDownload (torrentID, infoHash, isPrivate, cache, downloadPath, episodes, stageOpts) {
    if (this.destroyed || !infoHash) return false
    const hash = String(infoHash).toLowerCase()
    const request = [torrentID, infoHash, isPrivate, cache, downloadPath, episodes, stageOpts]
    const asked = JSON.stringify([downloadPath || '', episodes ?? null, wantsOf(stageOpts)])
    const again = this._relayWaiting.get(hash)?.isTrying ? this._relayWaiting.get(hash) : null // asked for again by itself
    const entry = await this._withStageEntryLock(hash, async () => {
      if (this.destroyed) return { result: false }
      const running = this._findTorboxStage(hash)?.entry || null
      if (running) {
        if (!running.asked.has(asked)) {
          running.asked.add(asked)
          running.waiting.push(request)
          running.show?.()
          const askHash = running.effectiveHash || hash
          await this._keepAsked(askHash, running.about, this._savedRequest(request, askHash))
        }
        return { result: true }
      }
      await this._closeChoice(hash, request)
      const intent = seasonalDeliveryIntent(episodes, stageOpts)
      const keptAlready = await this._torboxKeptMatch(hash, intent)
      if (keptAlready.matched) {
        await this._recordKeptSeasonalProof(hash, keptAlready, intent, stageOpts)
        await this.torboxKept.answered(hash, [this._savedRequest(request, hash)]).catch(() => {})
        const row = await this.torboxRow(hash).catch(() => null)
        if (row) await this._listKept(row)
        this.reportSoon()
        return { result: true }
      }
      if (this._isTorrentsToBring(hash, downloadPath, intent)) return { result: false }
      const ready = this._relayReady()
      if (!ready) {
        if (this._relayBlocksDirect() && !(await this._hasLocalCopy(hash, cache, intent))) {
          // Keep persisted `torbox.json` queue entries intact when settings are temporarily incomplete (R9),
          // surfacing the row as paused so fixing the address/access pass lets the viewer resume cleanly.
          const row = await this.torboxRow(hash).catch(() => null)
          if (row) await this._listKept({ ...row, paused: true })
          this.dispatchError('Download server: Check your download server address and access pass in Settings.')
          return { result: true }
        }
        return { result: false }
      }
      if (isPrivate || isPrivateLink(torrentID)) {
        if (this._relayFallbackP2p()) return { result: false }
        await this._refusePrivateStage(hash, request)
        return { result: true }
      }
      const held = this._relayWaiting.get(hash)
      if (again && held !== again) return { result: true } // paused or removed meanwhile
      if (held && !again && !held.isTrying) {
        const saved = this._savedRequest(request, hash)
        held.requests = held.requests.filter((one) => !givesWayTo(this._savedRequest(one, hash), saved))
        const isNew = !held.requests.some((one) => JSON.stringify(this._savedRequest(one, hash)) === JSON.stringify(saved))
        if (!isByViewer(stageOpts)) {
          // What the app asks for by itself waits its turn with the rest.
          if (isNew) {
            held.requests.push(request)
            await this._keepAsked(hash, held.about, saved)
          }
          this.dispatch('staging', hash)
          return { result: true }
        }
        this._relayWaiting.delete(hash)
      }
      const stageEntry = { relay: true, again, isAccepted: false, unsureAt: again?.unsureAt || '', tries: again?.tries || 0, currentRequest: request, controller: new AbortController(), stats: null, asked: new Set([asked]), waiting: [], written: [], done: null, isClosing: false, show: null, about: { name: hash, magnetURI: `magnet:?xt=urn:btih:${hash}`, addedAt: Date.now() } }
      stageEntry.reached = new Promise((resolve) => { stageEntry.onReached = resolve })
      if (held && !again && !held.isTrying) {
        for (const [, , , , path, eps, opts] of held.requests) {
          const key = JSON.stringify([path || '', eps ?? null, wantsOf(opts)])
          if (stageEntry.asked.has(key)) continue
          stageEntry.asked.add(key)
          stageEntry.waiting.push([torrentID, hash, isPrivate, cache, path, eps, opts])
        }
      }
      this._torboxStages.set(hash, stageEntry)
      return { stageEntry }
    })
    if (!entry.stageEntry) return entry.result
    const { stageEntry } = entry
    let isTaken = false
    try {
      isTaken = await this._startRelayStage(stageEntry, hash, request)
    } finally {
      if (!isTaken) this._endTorboxStage(hash, stageEntry)
    }
    return isTaken
  }

  /** The Download Server takes no private release, and nothing else may fetch it: said, and not asked again at the next start. */
  async _refusePrivateStage (hash, request) {
    await this.torboxKept.answered(hash, [this._savedRequest(request, hash)]).catch(() => {})
    this._tellRefused(hash, request, 'Private releases are not supported')
    await this._listAgain(hash, request[3])
    this.dispatchError('Download server: Private releases are not supported with this pass. Turn on regular downloads on error in Settings to get them directly.')
  }

  /**
   * The app is told which download was turned down for good, and why: AutoGrab would pick the same release again at its next check.
   * @param {string} hash as it was asked for by @param {any[]} request @param {unknown} error
   */
  _tellRefused (hash, [, , , , , episodes, stageOpts], error) {
    const target = normalizeSeasonalTargetReference(stageOpts)
    this.dispatch('refused', {
      infoHash: hash,
      reason: relayRefusalReason(error),
      message: plainRelayError(error),
      episodes: stageEpisodes(episodes),
      targetMediaId: target?.targetMediaId ?? null,
      targetEpisode: target?.targetEpisode ?? null,
      unattended: stageOpts?.unattended === true
    })
  }

  /**
   * The Download Server could not take a download for a passing reason (it does not answer, it is busy): it is asked for again by itself,
   * after a while that grows with each try (`RELAY_RETRY_MS`), one download at a time however many wait, and also after a restart. Until then
   * it is listed as waiting. Pausing or removing it ends that.
   * @param {string} hash @param {any[]} requests @param {{ about: any, size?: number, tries: number, noAnswer?: boolean, unsureAt?: string }} of
   */
  async _waitForRelay (hash, requests, { about, size = 0, tries, noAnswer = false, unsureAt = '' }) {
    this._relayWaiting.set(hash, { requests, about, size, tries, noAnswer, unsureAt, dueAt: Date.now() + this.relayRetryMs[Math.min(tries, this.relayRetryMs.length) - 1], isTrying: false })
    this._planRelay()
    await this.torboxKept.waits(hash, tries, unsureAt).catch(() => {})
  }

  /** What was waiting for the Download Server when the app was closed waits on. @param {string} infoHash @returns {Promise<boolean>} whether it was */
  async _waitAgain (infoHash) {
    const hash = String(infoHash || '').toLowerCase()
    if (this._relayWaiting.has(hash)) return true
    const saved = await this.torboxKept.waiting(hash).catch(() => null)
    if (!saved || this._findTorboxStage(hash) || this.destroyed) return false
    const { requests, waits: tries, unsureAt, jobs: _jobs, ...about } = saved
    for (const { downloadPath } of requests) if (downloadPath) this.stagedInto.add(downloadPath)
    this._relayWaiting.set(hash, {
      requests: requests.map(({ magnet, torrentUrl, private: isPrivate = false, downloadPath, episodes, stageOpts }) => [torrentUrl || magnet, hash, isPrivate, null, downloadPath || undefined, episodes ?? undefined, stageOpts || undefined]),
      about,
      size: 0,
      tries,
      unsureAt,
      dueAt: Date.now(),
      isTrying: false
    })
    this.dispatch('staging', hash)
    this.reportSoon()
    this._planRelay()
    return true
  }

  /** Something changed that can make the server take it: what waits is asked for now, one after another. @param {string} [only] one of them */
  _hurryRelay (only) {
    for (const [hash, one] of this._relayWaiting) if (!only || hash === only) one.dueAt = 0
    this._planRelay()
  }

  /** The server answers again: what waited for that is next. One it did answer about, or took on in vain, keeps its own time. */
  _relayAnswers () {
    for (const one of this._relayWaiting.values()) if (one.noAnswer) one.dueAt = 0
    this._planRelay()
  }

  /**
   * What the Download Server took on for a request at an earlier try, to go on with. Each new one counts against the access pass, so one is
   * added by itself only when the server surely has none, or the pass has no limit.
   * @param {any} relay @param {string} hash @param {string} what @param {any} stageEntry @param {AbortSignal} signal
   * @returns {Promise<{ job: any, selectedFiles?: string[] } | null>} null: a new one can be added
   */
  async _jobOnServer (relay, hash, what, stageEntry, signal) {
    const known = await this.torboxKept.jobOf(hash, what)
    const isKnown = !!known && known.server === String(relay.url || '')
    if (isKnown) {
      const { ok, job, status, code, error, transient } = await relay.getJobStatus(known.shareToken, { signal })
      if (ok && !['capped', 'error', 'missing'].includes(String(job.state || '').toLowerCase())) return { job: { ...job, shareToken: known.shareToken }, selectedFiles: known.selectedFiles }
      if (!ok && status !== 404 && status !== 410) throw Object.assign(new Error(status === 403 ? 'This access pass is expired or no longer active.' : error), { status, code, transient })
    }
    if (!stageEntry.again) return null // asked for by the viewer, or for the first time
    const pass = await relay.testPass({ signal })
    if (!pass.ok) throw Object.assign(new Error(pass.error), { status: pass.status, code: pass.code, transient: pass.transient })
    const isUnsure = !!stageEntry.unsureAt && stageEntry.unsureAt === String(relay.url || '')
    if (pass.maxJobs && (isKnown || isUnsure)) {
      throw Object.assign(new Error(`The download server ${isKnown ? 'no longer has this download' : 'did not say whether it took this download'}. Resume it to ask again.`), { isForViewer: true })
    }
    stageEntry.isPassSeen = true
    return null
  }

  _planRelay () {
    clearTimeout(this._relayTimer)
    if (this.destroyed || this._destroying || this._isAskingRelay || !this._relayWaiting.size) return
    const dueAt = Math.max(Math.min(...[...this._relayWaiting.values()].map((one) => one.dueAt)), (this._relayAskedAt || 0) + this.relayRetryGapMs)
    this._relayTimer = setTimeout(() => {
      this._isAskingRelay = true
      this._askRelayAgain().catch((error) => debug('Asking the Download Server again failed', error)).finally(() => {
        this._isAskingRelay = false
        this._relayAskedAt = Date.now()
        this._planRelay()
      })
    }, Math.max(0, dueAt - Date.now()))
    this._relayTimer.unref?.()
  }

  /** Ask for the one that waited longest past its time. Ends when the server took it, or did not. */
  async _askRelayAgain () {
    const [hash, one] = [...this._relayWaiting].sort((a, b) => a[1].dueAt - b[1].dueAt)[0]
    // Nothing can be asked without an address and a pass: a change of them asks at once (`_hurryRelay`).
    if (this.networking === 'offline' || (!this._relayReady() && this._relayBlocksDirect())) {
      one.dueAt = Date.now() + this.relayRetryMs.at(-1)
      return
    }
    const isStill = () => !this.destroyed && !this._destroying && this._relayWaiting.get(hash) === one
    one.isTrying = true
    try {
      const cache = await this.torrentCache.get(hash)
      for (const [id, , isPrivate, , ...wanted] of one.requests) {
        if (!isStill()) return
        const request = [id, hash, isPrivate, cache, ...wanted]
        // The viewer can have allowed regular downloads since.
        if (!await this.tryStageRelayDownload(...request) && isStill()) await this._goByTorrent(request, hash, one)
      }
      const entry = this._findTorboxStage(hash)?.entry
      if (entry) await Promise.race([entry.done, entry.reached])
    } finally {
      one.isTrying = false
      // Not put back to wait (`_waitForRelay`), so the server has it, or it is over.
      if (isStill()) this._relayWaiting.delete(hash)
      else if (one.isByTorrent && !this.destroyed && !this._destroying) {
        // Paused or removed before the engine had it.
        if (one.isPaused) await this.setPaused(this.torrents.find((torrent) => torrent.infoHash === hash), true)
        else {
          await this.untrackOne(hash, true, true)
          this.dispatch('untrack', hash)
        }
      }
    }
  }

  /** The rows of what waits for the Download Server. One that is being asked for has its own. */
  _relayWaitingRows () {
    return [...this._relayWaiting].filter(([hash]) => !this._findTorboxStage(hash)?.entry.stats).map(([infoHash, { about, size }]) => waitingRow(infoHash, about, size))
  }

  /**
   * None of a release's videos could be told to be what was asked for: they are listed, and nothing is downloaded until the viewer chose one.
   * @param {string} hash @param {any[]} request @param {{ about: any, files: any[], folder?: string }} release
   */
  _offerChoice (hash, request, { about, files, folder = '' }) {
    const list = files.map((file) => ({ name: file.name || basename(file.path || file.rel || ''), path: String(file.path || file.rel || file.name || ''), length: Math.max(0, Number(file.size ?? file.length) || 0) }))
    this._relayChoices.set(hash, { request, about, files: list, folder, kept: new Set() })
    this.dispatch('staging', hash)
    this.reportSoon()
  }

  /** A download for the Download Server ends with that question. What was asked for stays written down: asked again after a restart. */
  _endWithChoice (hash, effectiveHash, stageEntry, request, files, folder) {
    this._offerChoice(effectiveHash, [request[0], effectiveHash, ...request.slice(2)], { about: stageEntry.about, files, folder })
    this._endTorboxStage(hash, stageEntry)
  }

  /** The same is asked for again, or with the file known: the question is over. @param {string} hash @param {any[]} request */
  async _closeChoice (hash, request) {
    const choice = this._relayChoices.get(hash)
    const [, , , , , episodes, stageOpts] = choice?.request || []
    if (!choice || JSON.stringify(episodes ?? null) !== JSON.stringify(request[5] ?? null) || !isSameWork(stageOpts, request[6])) return
    this._relayChoices.delete(hash)
    const [before, now] = [choice.request, request].map((one) => this._savedRequest(one, hash))
    if (JSON.stringify(before) !== JSON.stringify(now)) await this.torboxKept.answered(hash, [before]).catch(() => {})
  }

  /** The viewer said which of the videos it is. @param {string} hash @param {number} index @param {boolean} isConfirmed */
  async _takeChoice (hash, index, isConfirmed) {
    const choice = this._relayChoices.get(hash)
    const file = choice?.files[index]
    const answer = bringInAnswer(file?.path || '')
    if (!file || answer === 'no' || (answer === 'ask' && !isConfirmed) || dangerousTorrentFileIndexes(choice.files).includes(index)) return
    const [torrentID, , isPrivate, cache, downloadPath, episodes, stageOpts] = choice.request
    const wants = { ...saidOfFilm(stageOpts), fileIndexHints: [{ source: 'index', index, path: file.path }] }
    // The server may hold all of it already: each new download there counts against the access pass.
    const whatOf = (opts) => JSON.stringify([episodes ?? null, wantsOf(opts)])
    const job = await this.torboxKept.jobOf(hash, whatOf(stageOpts))
    const request = [torrentID, hash, isPrivate, cache, downloadPath, episodes, wants]
    await this.torboxKept.ask(hash, choice.about, this._savedRequest(request, hash)) // before the open question goes, and what the server took on with it
    if (job && !job.selectedFiles) await this.torboxKept.tookOn(hash, whatOf(wants), job)
    const skipTorbox = typeof torrentID === 'string' && /^https?:\/\//i.test(torrentID.trim()) && this._relayDisallowsDirectP2p()
    if ((!skipTorbox && await this.tryStageTorboxDownload(...request)) || await this.tryStageRelayDownload(...request)) return
    await this._stageByTorrent(request, hash)
  }

  /** The rows of those releases. One that another episode is being fetched of has its own meanwhile. */
  _relayChoiceRows () {
    return [...this._relayChoices].filter(([hash]) => !this._findTorboxStage(hash)?.entry.stats && !this._relayWaiting.has(hash)).map(([infoHash, { about, files, folder, kept }]) => ({
      ...waitingRow(infoHash, about),
      wholePackFallback: true,
      episodes: describeEpisodeFiles(files.map((file, index) => ({ ...file, done: kept.has(index), downloaded: kept.has(index) ? file.length : 0 })), {
        keep: kept,
        fileHash: (file) => fileHashFor(infoHash, file.name, file.length),
        localPath: (file) => folder ? diskPath(folder, file.path) : null
      })
    }))
  }

  /** @returns {Promise<boolean>} */
  async _startRelayStage (stageEntry, hash, request) {
    const [torrentID, , , cache, downloadPath, episodes, stageOpts] = request
    const { controller } = stageEntry
    if (await this._hasLocalCopy(hash, cache, seasonalDeliveryIntent(episodes, stageOpts))) return false
    const isPrivate = await this._isKnownPrivate(hash, cache)
    if (controller.signal.aborted && !stageEntry.isClosing) return true
    if (isPrivate) {
      if (this._relayFallbackP2p()) return false
      this._endTorboxStage(hash, stageEntry)
      await this._refusePrivateStage(hash, request)
      return true
    }

    const targetDir = this._stageFolder(downloadPath)
    if (!targetDir) return false

    const source = this._relaySourcePayload(torrentID, hash)
    if (!source.magnet && !source.torrentBase64 && !source.torrentUrl) return false

    const relay = this.relayServer.clone()
    const { name, magnetURI, addedAt } = await this._listStage(stageEntry, hash, request, { isRelay: true })
    if (controller.signal.aborted) return true

    let effectiveHash = hash
    let effectiveMagnet = magnetURI
    stageEntry.effectiveHash = hash
    const keepWritten = async (jobName, allFiles, partialSubset = false) => {
      if (!stageEntry.written.length) return false
      if (stageEntry.written.some((file) => videoRx.test(file.path))) {
        await this.torboxKept.add(effectiveHash, { name: jobName || name, magnetURI: effectiveMagnet, addedAt, all: allFiles, ...(partialSubset ? { partial: true } : {}) }, stageEntry.written, () => true)
        return true
      }
      await this.removeWritten(effectiveHash, stageEntry.written)
      stageEntry.written.length = 0
      return false
    }

    stageEntry.done = (async () => {
      let latestJobName = name
      let latestAllFiles = []
      let latestPartialSubset = false
      try {
        const intent = seasonalDeliveryIntent(episodes, stageOpts)
        let candidateFiles = []
        let selectedFiles
        if (intent) {
          candidateFiles = this._relayLocalTorrentFiles(torrentID)
          if (!candidateFiles.length) {
            const inspected = await relay.inspectSource({ ...source, signal: controller.signal }).catch(() => null)
            if (inspected?.files?.length) candidateFiles = inspected.files
          }
          const packSel = candidateFiles.length > 1 ? this._relayPackSelection(candidateFiles, intent) : null
          if (packSel?.isNone) {
            if (controller.signal.aborted || this.destroyed) return
            return this._endWithChoice(hash, hash, stageEntry, request, candidateFiles, targetDir)
          }
          if (packSel) {
            selectedFiles = packSel.all ? undefined : packSel.files
          } else if (intent.fileIndexHints?.length) {
            const hintPaths = intent.fileIndexHints.map((h) => String(h.path || '').replace(/^\/+/, '')).filter(Boolean)
            if (hintPaths.length) selectedFiles = hintPaths
          }
        }
        if (controller.signal.aborted || this.destroyed) return

        const what = JSON.stringify([episodes ?? null, wantsOf(stageOpts)])
        const earlier = await this._jobOnServer(relay, hash, what, stageEntry, controller.signal)
        if (controller.signal.aborted || this.destroyed) return
        if (earlier) selectedFiles = earlier.selectedFiles
        const added = earlier ? { ok: true, job: earlier.job } : await relay.addJob({ ...source, selectedFiles, signal: controller.signal })
        if (added.ok && added.job?.shareToken && !earlier) await this.torboxKept.tookOn(hash, what, { server: String(relay.url || ''), shareToken: added.job.shareToken, ...(selectedFiles ? { selectedFiles } : {}) })
        if (controller.signal.aborted || this.destroyed) return
        if (!added.ok || !added.job?.shareToken) {
          if (stageEntry.isPassSeen && added.transient && added.status !== 429 && added.status !== 503 && !NOT_SENT.has(added.code)) stageEntry.unsureAt = String(relay.url || '')
          throw Object.assign(new Error(added.error || 'Could not add download to server'), {
            status: added.status || 0,
            code: added.code || '',
            transient: Boolean(added.transient)
          })
        }
        stageEntry.isAccepted = true
        stageEntry.onReached()
        this._relayAnswers()
        latestJobName = added.job.name || name
        if (typeof torrentID === 'string' && /^https?:\/\//i.test(torrentID.trim())) {
          const jobHash = normalizeTorrentInfoHash(added.job?.hash || added.job?.infoHash)
          if (jobHash && jobHash !== effectiveHash) {
            const prevHash = effectiveHash
            effectiveHash = jobHash
            effectiveMagnet = `magnet:?xt=urn:btih:${jobHash}`
            stageEntry.effectiveHash = jobHash
            stageEntry.about = { ...stageEntry.about, name: latestJobName, magnetURI: effectiveMagnet }
            await this.torboxKept.rekeyAsked(prevHash, jobHash, stageEntry.about).catch(() => {})
            if (!controller.signal.aborted && !this.destroyed) {
              this.dispatch('untrack', prevHash)
              this.dispatch('staging', jobHash)
            }
          }
        }
        stageEntry.stats = {
          ...stageEntry.stats,
          infoHash: effectiveHash,
          magnetURI: effectiveMagnet,
          name: latestJobName,
          size: Number(added.job.sizeBytes) || 0
        }
        this.reportSoon()

        let waitedOnServer = false
        const job = await relay.waitForJobReady(added.job.shareToken, {
          signal: controller.signal,
          onPoll: ({ percent, downRate, name: jName, sizeBytes, state }) => {
            if (state !== 'ready') waitedOnServer = true
            if (jName) latestJobName = jName
            stageEntry.stats = {
              ...stageEntry.stats,
              name: latestJobName,
              size: sizeBytes || stageEntry.stats.size,
              progress: Math.min(0.49, percent * 0.49),
              downloadSpeed: downRate
            }
            this.reportSoon()
          }
        })
        if (controller.signal.aborted || this.destroyed) return

        const jobFiles = Array.isArray(job.files) ? job.files : []
        if (!jobFiles.length) throw new Error('Download server returned no files for this release')
        latestJobName = job.name || latestJobName
        const hadSelectedFiles = Boolean(selectedFiles?.length)
        // If only a subset was requested and `/inspect` gave no larger full-pack manifest, omit `all` so a 1-episode
        // subset never poisons `torboxKept.all` and hijacks playback of other episodes in the same pack.
        if (hadSelectedFiles && candidateFiles.length <= jobFiles.length) {
          latestAllFiles = undefined
          latestPartialSubset = true
        } else {
          latestPartialSubset = false
          const manifestSource = candidateFiles.length > jobFiles.length ? candidateFiles : jobFiles
          latestAllFiles = manifestSource.map((f) => ({
            path: String(f.path || f.rel || f.name || '').replace(/^\/+/, ''),
            length: Math.max(0, Number(f.size ?? f.length) || 0)
          })).filter((f) => f.path)
        }

        const release = new StageFiles(jobFiles, {
          hash: effectiveHash,
          name: latestJobName,
          size: job.sizeBytes || 0,
          folder: targetDir,
          stageEntry,
          extrasTarget: stageOpts?.extrasTarget,
          intentOf: (reqEpisodes, reqOpts, files) => this._remapRelayIntentForSubset(seasonalDeliveryIntent(reqEpisodes, reqOpts), files, candidateFiles, hadSelectedFiles),
          progressOf: (ratio) => waitedOnServer ? 0.5 + ratio * 0.5 : ratio,
          onChange: () => this.reportSoon()
        })
        const hasVideo = release.choose(episodes, stageOpts)
        // The server could not say before what is in the release.
        if (!hasVideo && release.intent && wantedFiles(release.files, { intents: [release.intent] }).wholePackFallback) {
          return this._endWithChoice(hash, effectiveHash, stageEntry, request, release.files, targetDir)
        }
        if (!hasVideo) throw new Error('No safe downloadable files matched this request on the download server')
        stageEntry.show = () => release.report(stageEntry.stats?.downloadSpeed || 0)
        const places = await torboxWritePlaces(jobFiles, release.indexes, targetDir, {
          isKept: await this.torboxKept.lookUp(effectiveHash),
          companions: release.companions
        })
        if (controller.signal.aborted || this.destroyed) return
        release.setPlaces(places)

        const urlOf = (f) => async () => relay.fileDownloadUrl(job, f)

        for (const { idx, f, destPath, isThere } of places) {
          if (controller.signal.aborted || this.destroyed) return
          if (!isThere) {
            const { bytes } = await relay.downloadFileToDisk({
              getUrl: urlOf(f),
              destPath,
              totalSize: f.size,
              signal: controller.signal,
              ...this._noteWriting(effectiveHash, targetDir, f, ['.shiro-relay.part']),
              onProgress: (part) => release.received(idx, part)
            })
            stageEntry.written.push({ folder: targetDir, path: f.path, length: bytes })
          }
          await release.finished(idx, destPath)
        }

        if (controller.signal.aborted || this.destroyed) return

        const provenForKept = await this._proveStage(release, effectiveHash, stageOpts)
        await this.torboxKept.add(effectiveHash, { name: latestJobName, magnetURI: effectiveMagnet, addedAt, all: latestAllFiles, ...(latestPartialSubset ? { partial: true } : {}) }, stageEntry.written, () => !controller.signal.aborted, provenForKept)
        if (controller.signal.aborted || this.destroyed) return
        await this.torboxKept.answered(effectiveHash, [this._savedRequest(request, effectiveHash)])
        if (effectiveHash !== hash) {
          await this.torboxKept.answered(hash, [this._savedRequest(request, hash)]).catch(() => {})
        }
        const row = await this.torboxRow(effectiveHash)
        if (controller.signal.aborted || this.destroyed) return
        debug(`Relay server download completed for ${effectiveHash} (${places.length} file(s))`)
        if (effectiveHash !== hash) this.dispatch('untrack', hash)
        if (stageEntry.waiting.length) {
          this.dispatch('staging', effectiveHash)
        } else if (row) {
          await this._listKept(row, () => !controller.signal.aborted)
        }
        this._endTorboxStage(hash, stageEntry)
        this.reportSoon()
      } catch (err) {
        const aborted = controller.signal.aborted || this.destroyed
        if (aborted) {
          stageEntry.waiting.splice(0)
          this._endTorboxStage(hash, stageEntry)
          this.reportSoon()
          return
        }
        debug(`Relay server stage error for ${hash}:`, err?.message || err)
        await keepWritten(latestJobName, latestAllFiles, latestPartialSubset).catch(() => {})
        if (this._relayFallbackP2p()) {
          const requests = [request, ...stageEntry.waiting.splice(0)]
          this._endTorboxStage(hash, stageEntry)
          if (effectiveHash !== hash) this.dispatch('untrack', hash)
          this.reportSoon()
          for (const one of requests) {
            const nextHash = (effectiveHash && one[1] === hash) ? effectiveHash : (one[1] || effectiveHash)
            const nextReq = nextHash !== one[1] ? [one[0], nextHash, ...one.slice(2)] : one
            await this._goByTorrent(nextReq, nextHash, stageEntry.again)
          }
        } else {
          const errStatus = Number(err?.status) || 0
          if (isPassingFailure(err)) {
            if (controller.signal.aborted || this.destroyed) return
            const requests = [request, ...stageEntry.waiting.splice(0)].map((one) => [one[0], one[1] === hash || !one[1] ? effectiveHash : one[1], ...one.slice(2)])
            // Something of it came whole: the next try is a first one again.
            const tries = stageEntry.written.length ? 1 : stageEntry.tries + 1
            const noAnswer = !stageEntry.isAccepted && (!errStatus || errStatus === 502 || errStatus === 504 || errStatus >= 520)
            const isWaiting = this._waitForRelay(effectiveHash, requests, { about: stageEntry.about, size: stageEntry.stats?.size || 0, tries, noAnswer, unsureAt: stageEntry.unsureAt })
            this._endTorboxStage(hash, stageEntry)
            if (effectiveHash !== hash) this.dispatch('untrack', hash)
            await isWaiting
            this.reportSoon()
            if (!stageEntry.tries) this.dispatchError(`Download server: ${plainRelayError(err).replace(/ Try again[^.]*\.$/, '')} Shiro tries again by itself.`)
            return
          }
          // Only the viewer can ask for it again: what it is for stays written down, as with a pause.
          if (err?.isForViewer) await this.torboxKept.waits(hash, 0).catch(() => {})
          else await this.torboxKept.answered(effectiveHash, [this._savedRequest(request, effectiveHash)]).catch(() => {})
          if (effectiveHash !== hash) {
            await this.torboxKept.answered(hash, [this._savedRequest(request, hash)]).catch(() => {})
          }
          this._tellRefused(hash, request, err)
          const hasWaiting = stageEntry.waiting.length > 0
          if (effectiveHash !== hash) this.dispatch('untrack', hash)
          if (hasWaiting) this.dispatch('staging', effectiveHash)
          else await this._listAgain(effectiveHash, cache)
          this._endTorboxStage(hash, stageEntry)
          this.reportSoon()
          this.dispatchError(`Download server: ${plainRelayError(err)}`)
        }
      } finally {
        if (stageEntry.isClosing || stageEntry.keepWrittenOnAbort) {
          await keepWritten(latestJobName, latestAllFiles, latestPartialSubset).catch(() => {})
        }
      }
    })()

    return true
  }
}
