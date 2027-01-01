import { cache, caches } from '@/modules/cache.js'
import { loadedTorrent, completedTorrents, seedingTorrents, stagingTorrents, stagedTargetMemory } from '@/modules/torrent.js'
import { writable } from 'simple-store-svelte'
import { equalsIgnoreCase } from '@/modules/util.js'
import { torrentMediaIdForFiles } from '@/modules/torrentEpisodes.js'
import { playGuessRefuted } from '@/modules/anime/playGuess.js'
import { provenSpan, spanHolds, proofsAgree, recordHoldsEpisode, provenFileOf, provenPaths, keptPastExpiry } from '@/modules/anime/joinedFile.js'
import { markedWrong } from '@/modules/library/wrongEpisode.js'

// The cache is structured as an array of objects with the following properties: { hash, mediaId, episodeRange: { first, last }, episode, season, parseObject, files: [{ mediaId, episodeRange: { first, last }, episode, season, parseObject, fileHash, cachedAt, updatedAt, locked, failed, seasonalRuntimeVerified }], cachedAt, updatedAt, locked, failed }
const hashes = writable(cache.getEntry(caches.HISTORY, 'animeResolvedHash') || [])
/** Increments whenever animehash history changes so UI caches (e.g. EpisodeList) invalidate reliably. */
export const animeHashVersion = writable(0)
// Persisted seasonal rows describe a past proof.  Only this renderer session has received a
// live worker `File#done` event, so strict AutoGrab lookups require this volatile witness (or
// an explicit user lock) instead of trusting a stale cache after files were moved/deleted.
const liveSeasonalFileMappings = new Set()

function liveSeasonalMappingKey (hash, fileHash) {
  return `${String(hash || '').trim().toLowerCase()}\u0000${String(fileHash || '').trim()}`
}

function clearLiveSeasonalMappingsForHash (hash) {
  const prefix = `${String(hash || '').trim().toLowerCase()}\u0000`
  for (const key of liveSeasonalFileMappings) {
    if (key.startsWith(prefix)) liveSeasonalFileMappings.delete(key)
  }
}

/**
 * Forget volatile worker witnesses without deleting the user's persisted mapping history.
 * A background-worker crash, an explicit untrack, or a new stage run means a past File#done
 * signal no longer proves the currently active swarm has that child file available.
 *
 * @param {string | null | undefined} [hash]
 */
export function clearSeasonalRuntimeProofs (hash) {
  if (hash == null || String(hash).trim() === '') {
    liveSeasonalFileMappings.clear()
    return
  }
  clearLiveSeasonalMappingsForHash(hash)
}

// Secondary O(1) indexes over `hashes.value` so getHash/getId/setHash/provenFileHash avoid
// linear scans across the entire resolved-hash history.
let indexedHashesRef = null
let indexedHashesLen = -1
/** @type {Map<string, any>} */
let byHashIndex = new Map()
/** @type {Map<string, any>} */
let byFileHashIndex = new Map()
/** @type {Map<any, Set<any>>} */
let byMediaIndex = new Map()

function indexMediaEntry (mediaId, entry) {
  if (mediaId == null) return
  let bucket = byMediaIndex.get(mediaId)
  if (!bucket) {
    bucket = new Set()
    byMediaIndex.set(mediaId, bucket)
  }
  bucket.add(entry)
}

function rebuildHashIndexes (list = hashes.value) {
  byHashIndex = new Map()
  byFileHashIndex = new Map()
  byMediaIndex = new Map()
  if (Array.isArray(list)) {
    for (let i = 0; i < list.length; i++) {
      const item = list[i]
      if (!item) continue
      const h = typeof item.hash === 'string' ? item.hash.toLowerCase() : ''
      if (h && !byHashIndex.has(h)) byHashIndex.set(h, item)
      indexMediaEntry(item.mediaId, item)
      if (Array.isArray(item.files)) {
        for (let j = 0; j < item.files.length; j++) {
          const f = item.files[j]
          if (!f) continue
          const fh = typeof f.fileHash === 'string' ? f.fileHash.toLowerCase() : ''
          if (fh && !byFileHashIndex.has(fh)) byFileHashIndex.set(fh, item)
          indexMediaEntry(f.mediaId, item)
        }
      }
    }
  }
  indexedHashesRef = list
  indexedHashesLen = Array.isArray(list) ? list.length : -1
}

function ensureHashIndexes () {
  const list = hashes.value
  if (list !== indexedHashesRef || (Array.isArray(list) ? list.length : -1) !== indexedHashesLen) {
    rebuildHashIndexes(list)
  }
}

// The history was reset (Settings): what is held here goes with it, or the next record written would bring all of it back.
cache.history?.subscribe?.((history) => {
  const stored = Array.isArray(history?.animeResolvedHash) ? history.animeResolvedHash : []
  if (stored === hashes.value || (!stored.length && !hashes.value.length)) return
  hashes.value = stored
  rebuildHashIndexes(stored)
  animeHashVersion.value = (animeHashVersion.value || 0) + 1
})

function unindexMediaEntryIfUnused (mediaId, entry) {
  if (mediaId == null) return
  if (entry.mediaId === mediaId) return
  if (Array.isArray(entry.files) && entry.files.some(f => f && f.mediaId === mediaId)) return
  const bucket = byMediaIndex.get(mediaId)
  if (bucket) {
    bucket.delete(entry)
    if (bucket.size === 0) byMediaIndex.delete(mediaId)
  }
}

function indexSingleEntry (entry) {
  if (!entry) return
  const h = typeof entry.hash === 'string' ? entry.hash.toLowerCase() : ''
  if (h && !byHashIndex.has(h)) byHashIndex.set(h, entry)
  indexMediaEntry(entry.mediaId, entry)
  if (Array.isArray(entry.files)) {
    for (let j = 0; j < entry.files.length; j++) {
      const f = entry.files[j]
      if (!f) continue
      const fh = typeof f.fileHash === 'string' ? f.fileHash.toLowerCase() : ''
      if (fh && !byFileHashIndex.has(fh)) byFileHashIndex.set(fh, entry)
      indexMediaEntry(f.mediaId, entry)
    }
  }
}

function write (data, skipRebuild = false) {
    if (!skipRebuild) rebuildHashIndexes(data)
    else {
      indexedHashesRef = data
      indexedHashesLen = Array.isArray(data) ? data.length : -1
    }
    animeHashVersion.value = (animeHashVersion.value || 0) + 1
    cache.setEntry(caches.HISTORY, 'animeResolvedHash', data)
}

// Memoize the 4 active-torrent hash sets across getHash() calls when the torrent store references are unchanged.
let cachedTorrentSets = null
function getActiveTorrentHashSets () {
  const loadedVal = loadedTorrent.value
  const seedingVal = seedingTorrents.value
  const stagingVal = stagingTorrents.value
  const completedVal = completedTorrents.value
  if (
    cachedTorrentSets &&
    cachedTorrentSets.loadedVal === loadedVal &&
    cachedTorrentSets.seedingVal === seedingVal &&
    cachedTorrentSets.stagingVal === stagingVal &&
    cachedTorrentSets.completedVal === completedVal
  ) {
    return cachedTorrentSets
  }
  const lower = (hash) => typeof hash === 'string' ? hash.toLowerCase() : hash
  const loadedHash = lower(loadedVal?.infoHash)
  const seedingHashes = new Set((seedingVal || []).map(torrent => lower(torrent.infoHash)).filter(Boolean))
  const stagingHashes = new Set((stagingVal || []).map(torrent => lower(torrent.infoHash)).filter(Boolean))
  const completedHashes = new Set((completedVal || []).map(torrent => lower(torrent.infoHash)).filter(Boolean))
  const availableHashes = new Set([...completedHashes, ...stagingHashes, ...seedingHashes, loadedHash].filter(Boolean))
  cachedTorrentSets = { loadedVal, seedingVal, stagingVal, completedVal, loadedHash, seedingHashes, stagingHashes, completedHashes, availableHashes }
  return cachedTorrentSets
}

function pushFiles(files, data) {
    files.push({
        fileHash: data.fileHash,
        mediaId: data.mediaId,
        ...(data.episodeRange ? { episodeRange: data.episodeRange } : {}),
        ...(data.episode || data.episode === 0 ? { episode: Number.isFinite(Number(data.episode)) ? Number(data.episode) : data.episode } : {}),
        ...(data.season ? { season: Number(data.season) || data.season } : {}),
        parseObject: data.parseObject,
        ...(data.seasonalRuntimeVerified ? { seasonalRuntimeVerified: true, seasonalFilePath: data.seasonalFilePath } : {}),
        ...(data.locked ? { locked: data.locked } : {}),
        ...(data.locked && data.alongside ? { alongside: true } : {}),
        ...(data.failed && !data.locked ? { failed: data.failed } : {}),
        cachedAt: Date.now(),
        updatedAt: data.at || Date.now()
    })
}

/** @param {string} hash @param {any} data `at`: when the viewer said it, where that is kept in the Library too (library/playerCorrection.js) */
export function setHash(hash, data) {
    if (!hash) return // a file from the disk is no download: kept under no hash, its record could never be found again
    ensureHashIndexes()
    const lowerHash = typeof hash === 'string' ? hash.toLowerCase() : ''
    const existing = lowerHash ? byHashIndex.get(lowerHash) : hashes.value.find(item => equalsIgnoreCase(item.hash, hash))
    if (existing) {
        const prevRootMediaId = existing.mediaId
        let prevFileMediaId
        let addedFileHash = null
        let indexedFileMediaId
        if (data.fileHash) {
            const files = existing.files || []
            const existingFile = files.find(item => equalsIgnoreCase(item.fileHash, data.fileHash))
            prevFileMediaId = existingFile?.mediaId
            const protectedRuntimeProof = !!(existingFile?.seasonalRuntimeVerified && !data.locked && !data.seasonalRuntimeVerified)
            const protectedLock = !!(existingFile?.locked && !data.locked)
            // A user-locked File Editor override or runtime-verified seasonal child is stricter evidence
            // than the filename parser or fallback. Never overwrite either unless `data.locked` is set.
            if (protectedLock || protectedRuntimeProof) {
                existing.files = files
            } else if (existingFile) {
                Object.assign(existingFile, {
                    mediaId: data.mediaId,
                    ...(data.episodeRange ? { episodeRange: data.episodeRange } : {}),
                    ...(data.episode || data.episode === 0 ? { episode: Number.isFinite(Number(data.episode)) ? Number(data.episode) : data.episode } : {}),
                    ...(data.season ? { season: Number(data.season) || data.season } : {}),
                    parseObject: data.parseObject,
                    ...(data.seasonalRuntimeVerified ? { seasonalRuntimeVerified: true, seasonalFilePath: data.seasonalFilePath } : {}),
                    ...(data.locked ? { locked: data.locked } : {}),
                    ...(data.failed && !data.locked ? { failed: data.failed } : {}),
                    updatedAt: data.at || Date.now()
                })
                if (!data.seasonalRuntimeVerified) {
                    delete existingFile.seasonalRuntimeVerified
                    delete existingFile.seasonalFilePath
                }
                // Set by the viewer through another file of the pack ("Change show"), not by itself: a later change takes it along again.
                if (data.locked && data.alongside) existingFile.alongside = true
                else delete existingFile.alongside
                if ((data.locked || !data.failed) && existingFile.failed) delete existingFile.failed
                if (!data.episode && existingFile.episode) delete existingFile.episode
                if (!data.season && existingFile.season) delete existingFile.season
                if (!data.episodeRange && existingFile.episodeRange) delete existingFile.episodeRange
                indexedFileMediaId = existingFile.mediaId
            } else {
                pushFiles(files, data)
                addedFileHash = typeof data.fileHash === 'string' ? data.fileHash.toLowerCase() : ''
                indexedFileMediaId = data.mediaId
            }
            existing.files = files
            if (!protectedLock && !protectedRuntimeProof && (!data.failed || data.locked)) {
                // One file's mapping must not move the whole torrent: re-pointing a pack's file to
                // its OVA used to switch the card to the OVA. The torrent follows most of its files.
                existing.mediaId = torrentMediaIdForFiles(files, existing.mediaId ?? stagedTargetMemory.recall(hash)?.mediaId, data.mediaId, data.torrentFileCount)
                existing.updatedAt = Date.now()
            }
            if ((data.locked || !data.failed) && existing.failed) delete existing.failed
            if (!data.episode && existing.episode) delete existing.episode
            if (!data.season && existing.season) delete existing.season
            if (!data.episodeRange && existing.episodeRange) delete existing.episodeRange
        } else {
            Object.assign(existing, {
                hash,
                mediaId: data.mediaId,
                ...(data.episodeRange ? { episodeRange: data.episodeRange } : {}),
                ...(data.episode || data.episode === 0 ? { episode: Number.isFinite(Number(data.episode)) ? Number(data.episode) : data.episode } : {}),
                ...(data.season ? { season: Number(data.season) || data.season } : {}),
                parseObject: data.parseObject,
                ...(data.locked ? { locked: data.locked } : {}),
                ...(data.failed && !data.locked ? { failed: data.failed } : {}),
                updatedAt: Date.now()
            })
            if ((data.locked || !data.failed) && existing.failed) delete existing.failed
            if (!data.episode && existing.episode) delete existing.episode
            if (!data.season && existing.season) delete existing.season
            if (!data.episodeRange && existing.episodeRange) delete existing.episodeRange
        }
        if (addedFileHash && !byFileHashIndex.has(addedFileHash)) byFileHashIndex.set(addedFileHash, existing)
        indexMediaEntry(existing.mediaId, existing)
        if (indexedFileMediaId !== undefined) indexMediaEntry(indexedFileMediaId, existing)
        if (prevRootMediaId !== existing.mediaId) unindexMediaEntryIfUnused(prevRootMediaId, existing)
        if (prevFileMediaId !== undefined && prevFileMediaId !== indexedFileMediaId) unindexMediaEntryIfUnused(prevFileMediaId, existing)
    } else {
        const files = []
        if (data.fileHash) pushFiles(files, data)
        const created = {
            hash,
            // A first file mapping on a staged pack (the user re-pointing one file to an OVA) must
            // not name the whole torrent after that file: its unmapped files keep the staged entry.
            mediaId: data.fileHash
                ? torrentMediaIdForFiles(files, stagedTargetMemory.recall(hash)?.mediaId, data.mediaId, data.torrentFileCount)
                : data.mediaId,
            ...(!files?.length ? {
                ...(data.episodeRange ? { episodeRange: data.episodeRange } : {}),
                ...(data.episode || data.episode === 0 ? { episode: Number.isFinite(Number(data.episode)) ? Number(data.episode) : data.episode } : {}),
                ...(data.season ? { season: Number(data.season) || data.season } : {}),
                parseObject: data.parseObject,
                ...(data.locked ? { locked: data.locked } : {}),
                ...(data.failed && !data.locked ? { failed: data.failed } : {})
            } : {}),
            cachedAt: Date.now(),
            updatedAt: Date.now(),
            files
        }
        hashes.value.push(created)
        indexSingleEntry(created)
    }
    write(hashes.value, true)
}

/** The viewer's own word about one file of a download is taken back: what is known of the file is found out again. @param {string} hash @param {string} fileHash */
export function forgetFile (hash, fileHash) {
  ensureHashIndexes()
  const item = byHashIndex.get(String(hash || '').toLowerCase())
  if (!fileHash || !item?.files?.some((file) => equalsIgnoreCase(file.fileHash, fileHash))) return
  item.files = item.files.filter((file) => !equalsIgnoreCase(file.fileHash, fileHash))
  write(hashes.value)
}

function normalizedSeasonalFileMapping (value) {
  const fileHash = String(value?.fileHash || '').trim()
  const mediaId = Number(value?.targetMediaId ?? value?.mediaId)
  const episode = Number(value?.targetEpisode ?? value?.episode)
  if (!fileHash || !Number.isInteger(mediaId) || mediaId <= 0 || !Number.isInteger(episode) || episode < 0) return null
  const filePath = String(value?.filePath || '').trim()
  // What a file of several catalogue episodes holds (joinedFile.js); a span that leaves its own episode out is not kept.
  const span = provenSpan(value?.span)
  return { fileHash, mediaId, episode, ...(spanHolds(span, episode) ? { span } : {}), ...(filePath ? { seasonalFilePath: filePath } : {}) }
}

/**
 * Reconcile the independently verified seasonal child mappings for one torrent.
 *
 * A root infohash describes a swarm and must never be reassigned to the last target whose
 * file finished.  These mappings live only on child files, are atomically replaced on every
 * worker update, and deliberately yield to user-locked corrections.  Non-locked parser
 * guesses for the same file are replaced by this stronger proof and cannot later overwrite it
 * through `setHash`.
 *
 * @param {string} hash
 * @param {unknown} hash
 * @param {unknown} mappings
 * @param {{ merge?: boolean }} [opts] When `merge: true`, add/update only the incoming file proofs without wiping sibling episodes on the same pack hash (TorBox / Download Server multi-episode packs & post-restart DiskProof).
 */
export function replaceSeasonalFileMappings (hash, mappings, { merge = false } = {}) {
  const normalizedHash = String(hash || '').trim().toLowerCase()
  if (!normalizedHash) return
  const byFileHash = new Map()
  const conflicting = new Set()
  for (const raw of Array.isArray(mappings) ? mappings : []) {
    const mapping = normalizedSeasonalFileMapping(raw)
    if (!mapping) continue
    const previous = byFileHash.get(mapping.fileHash)
    if (previous && !proofsAgree(previous, mapping)) {
      conflicting.add(mapping.fileHash)
      continue
    }
    // Two episodes proved to one file that holds them both (the same span on each proof) are one record; its span answers
    // for each (`recordHoldsEpisode`). Before, they counted as two claims and both were dropped.
    byFileHash.set(mapping.fileHash, previous || mapping)
  }
  for (const fileHash of conflicting) byFileHash.delete(fileHash)

  ensureHashIndexes()
  let existing = byHashIndex.get(normalizedHash)
  const previousFiles = Array.isArray(existing?.files) ? existing.files : []
  const lockedFileHashes = new Set(previousFiles.filter((file) => file?.locked).map((file) => file.fileHash))
  const accepted = [...byFileHash.values()].filter((mapping) => !lockedFileHashes.has(mapping.fileHash))
  if (!existing && !accepted.length) return

  if (!merge) clearLiveSeasonalMappingsForHash(normalizedHash)

  if (!existing) {
    existing = {
      hash: normalizedHash,
      mediaId: null,
      cachedAt: Date.now(),
      updatedAt: Date.now(),
      files: []
    }
    hashes.value.push(existing)
  }

  const replacing = new Set(accepted.map((mapping) => mapping.fileHash))
  // Full replacement (WebTorrent P2P) removes every previous seasonal row first; additive merge
  // (TorBox / Download Server / DiskProof) preserves sibling proven episodes on the same pack hash.
  const retained = previousFiles.filter((file) =>
    (merge || !file?.seasonalRuntimeVerified) && !replacing.has(file?.fileHash)
  )
  existing.hash = normalizedHash
  existing.files = [
    ...retained,
    ...accepted.map((mapping) => ({
      fileHash: mapping.fileHash,
      mediaId: mapping.mediaId,
      // A joined file is filed under the first episode it holds, whichever of its episodes was asked: the file starts there,
      // and its record (the player's saved position, the row's number) must not change with the episode that was proved first.
      episode: mapping.span ? mapping.span.first : mapping.episode,
      ...(mapping.span ? { episodeRange: mapping.span } : {}),
      seasonalRuntimeVerified: true,
      ...(mapping.seasonalFilePath ? { seasonalFilePath: mapping.seasonalFilePath } : {}),
      cachedAt: Date.now(),
      updatedAt: Date.now()
    }))
  ]
  for (const mapping of accepted) {
    liveSeasonalFileMappings.add(liveSeasonalMappingKey(normalizedHash, mapping.fileHash))
  }
  existing.updatedAt = Date.now()
  write(hashes.value)
}

/**
 * The file of a download that is known to be an episode (joinedFile.js `provenFileOf`: the server's proof, or the viewer's own
 * choice for that file), as its file key; null when there is none. A play of that episode pins this file (torrent.js `add`).
 * @param {unknown} hash the download @param {unknown} mediaId @param {unknown} episode
 * @returns {string | null}
 */
export function provenFileHash (hash, mediaId, episode) {
  const wanted = String(hash || '').trim().toLowerCase()
  if (!wanted) return null
  ensureHashIndexes()
  const item = byHashIndex.get(wanted)
  return provenFileOf(item?.files, mediaId, episode)?.fileHash || null
}

/**
 * What the stored proofs say a file on disk is (joinedFile.js `provenPaths`), for the Library's scan: a file the server
 * proved is listed as what it was proved to be, not as what its name reads as. `provenFileLookup` reads the proofs once
 * for a whole scan.
 */
export const provenFileLookup = () => provenPaths(hashes.value)
/** @param {unknown} diskPath */
export const provenFileAtPath = (diskPath) => provenFileLookup()(diskPath)

/**
 * The episode a download was played for is a guess written before its files were known. Once they are identified, a guess they
 * refute is dropped (playGuess.js says when): the download then stands only for the episodes its own files are.
 * @param {string} hash the download @param {number} videoCount how many video files it has
 * @returns {boolean} whether a guess was dropped
 */
export function dropRefutedPlayGuess (hash, videoCount) {
  ensureHashIndexes()
  const lowerHash = typeof hash === 'string' ? hash.toLowerCase() : ''
  const item = lowerHash ? byHashIndex.get(lowerHash) : hashes.value.find((entry) => equalsIgnoreCase(entry.hash, hash))
  if (!item || !playGuessRefuted(item, item.files, videoCount)) return false
  delete item.episode
  delete item.episodeRange
  item.updatedAt = Date.now()
  write(hashes.value, true)
  return true
}

export function getHash(mediaId, data, ignoreCached = false, ignoreExpiry = false, allHashes = false) {
  ensureHashIndexes()
  const candidates = byMediaIndex.get(mediaId)
  if (!candidates || candidates.size === 0) return allHashes ? [] : null
  const fileOnly = !!data?.fileOnly
  const seasonalRuntimeVerifiedOnly = !!data?.seasonalRuntimeVerifiedOnly
  const requestedEpisode = Number.isFinite(Number(data?.episode)) ? Number(data.episode) : data?.episode
  // Hashes are compared without regard to the case of their letters (the original app's e248ea73).
  const lower = (hash) => typeof hash === 'string' ? hash.toLowerCase() : hash
  const { loadedHash, seedingHashes, stagingHashes, completedHashes, availableHashes: activeHashes } = getActiveTorrentHashSets()
  const availableHashes = ignoreCached ? null : activeHashes
  const getPriority = (hash) => {
    if (equalsIgnoreCase(hash, loadedHash)) return 0
    if (seedingHashes.has(lower(hash))) return 1
    if (stagingHashes.has(lower(hash))) return 2
    if (completedHashes.has(lower(hash))) return 3
    return 4
  }

  const foundHashes = []
  const now = Date.now()
  const cacheDuration = cache.getMedia(mediaId)?.status === 'FINISHED' ? 7 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000
  const filtered = []
  for (const item of candidates) {
    if (ignoreCached || availableHashes.has(lower(item.hash)) || (item.files?.length && item.files.some(file => availableHashes.has(lower(file.fileHash))))) {
      filtered.push(item)
    }
  }
  for (const item of filtered) {
    let matchFound = false
    // A torrent root and the historical "semi file" form only prove a swarm association.
    // AutoGrab's strict lookup must use an actual child record, optionally one verified by
    // the runtime oracle (or explicitly locked by the user), so a shared parent pack cannot
    // stand in for every episode it happens to contain.
    if (!fileOnly && !seasonalRuntimeVerifiedOnly && item.mediaId === mediaId && item.episode === requestedEpisode && (item.parseObject || data?.client) && (ignoreExpiry || item.locked || (item.updatedAt >= now - cacheDuration))) matchFound = true // Root match
    else if (Array.isArray(item.files) && item.files?.length) {
      const semiMatch = !fileOnly && !seasonalRuntimeVerifiedOnly
        ? item.files.find(file => item.mediaId === mediaId && recordHoldsEpisode(file, requestedEpisode) && (item.parseObject || data?.client)) // Semi file-level match: item-level mediaId
        : null
      if (semiMatch && (ignoreExpiry || item.locked || (item.updatedAt >= now - cacheDuration))) matchFound = true
      else {
        const fullMatch = item.files.find(file =>
          file.mediaId === mediaId &&
          recordHoldsEpisode(file, requestedEpisode) &&
          (file.parseObject || data?.client) &&
          (!seasonalRuntimeVerifiedOnly || file.locked || (
            file.seasonalRuntimeVerified && liveSeasonalFileMappings.has(liveSeasonalMappingKey(item.hash, file.fileHash))
          ))
        ) // Full file-level match: file-level mediaId
        // A proven joined file's record does not go stale (`keptPastExpiry`).
        if (fullMatch && (ignoreExpiry || fullMatch.locked || keptPastExpiry(fullMatch) || (fullMatch.updatedAt >= now - cacheDuration))) matchFound = true
      }
    } else if (!fileOnly && !seasonalRuntimeVerifiedOnly && data?.batchGuess && item.mediaId === mediaId && !item.episode && item.episode !== 0 && (item.parseObject || data?.client) && (ignoreExpiry || item.locked || (item.updatedAt >= now - cacheDuration))) matchFound = true
    // A download the viewer marked as not this episode ("Wrong episode", library/wrongEpisode.js) is not this episode's.
    if (matchFound && !markedWrong(item.hash, mediaId, requestedEpisode)) foundHashes.push(item.hash)
  }

  if (foundHashes.length === 0) return allHashes ? [] : null
  if (allHashes) return foundHashes.sort((hashA, hashB) => getPriority(hashA) - getPriority(hashB))
  return foundHashes.reduce((best, current) => getPriority(current) < getPriority(best) ? current : best)
}

export function getLastBatchHash (mediaId, episode) {
  if (mediaId == null) return null
  const byShow = cache.getEntry(caches.HISTORY, 'lastMagnet')?.[String(mediaId)]
  const candidate = String(byShow?.batch?.hash || '').trim()
  if (!candidate) return null
  const { availableHashes } = getActiveTorrentHashSets()
  if (!availableHashes.has(candidate.toLowerCase())) return null
  if (Number.isFinite(Number(episode)) && markedWrong(candidate, mediaId, Number(episode))) return null
  return candidate
}

export function getId(hash, data, ignoreExpiry = false) {
    ensureHashIndexes()
    const lowerHash = typeof hash === 'string' ? hash.toLowerCase() : ''
    const item = lowerHash ? (byHashIndex.get(lowerHash) || byFileHashIndex.get(lowerHash)) : hashes.value.find(entry => equalsIgnoreCase(entry.hash, hash) || entry.files?.some(file => equalsIgnoreCase(file.fileHash, hash)))
    if (!item) return null
    if (!data.fileHash && (ignoreExpiry || item.locked || (item.updatedAt >= Date.now() - (cache.getMedia(item.mediaId)?.status === 'FINISHED' ? 7 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000)))) return item // No fileHash: use top-level match
    else if (Array.isArray(item.files)) { // fileHash exists: try to find matching file
        const file = item.files.find(file => equalsIgnoreCase(file.fileHash, data.fileHash))
        if (file && (ignoreExpiry || file.locked || keptPastExpiry(file) || (file.updatedAt >= Date.now() - (cache.getMedia(file.mediaId)?.status === 'FINISHED' ? 7 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000)))) return file
    }
    return null
}