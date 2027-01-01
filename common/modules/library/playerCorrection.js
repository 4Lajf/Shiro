/**
 * What the viewer sets for a file in the player's File Manager (modals/manager) or in the Downloads list (modals/episode): kept with its download, and for a file on this
 * disk in the Library's list, which the Library and the next play of the file read.
 */
import { setHash } from '@/modules/anime/animehash.js'
import { namedRun, provenSpan } from '@/modules/anime/joinedFile.js'
import { placeFromPlayer } from './diskMap.js'

/**
 * A download's file the viewer set: its record, and the Library's entry of the same file, both with the one time. Two times would make the
 * later written one a newer word of the viewer's at the next play. One that is not whole yet is none of the Library's files: it is kept for
 * the scan that finds it, as long as the download is listed (diskMap.js `isToCome`).
 * @param {string} infoHash @param {any} record as `setHash` takes it, with its `mediaId` and `episode`
 * @param {{ path?: string, size?: number, span?: { first: number, last: number } | null }} place where the file is on this disk, if it is known
 */
export function keepViewersWord (infoHash, record, { path, size = 0, span = null }) {
  const at = Date.now()
  setHash(infoHash, { ...record, at })
  const { mediaId, episode } = record
  if (path && mediaId) placeFromPlayer({ path, size, mediaId, episode: span || Array.isArray(episode) ? null : episode, span, add: true, at, ...(infoHash ? { download: infoHash } : {}) })
}

/**
 * @param {any} file the player's file, its `media` already as the viewer set it
 * @param {{ alongside?: boolean }} [opts] `alongside`: it goes along with another file of the pack that was set
 */
export function keepCorrection (file, { alongside = false } = {}) {
  const own = file.media
  const range = provenSpan(own.episodeRange)
  // A file of several episodes is filed under the first it holds, as a proven one is.
  if (range) own.episode = range.first
  // A file the server proved has no reading of its name: it needs one to be found again as a download of this episode.
  own.parseObject = { ...own.parseObject, file_name: own.parseObject?.file_name || file.name }
  own.locked = true
  own.failed = false
  if (alongside) own.alongside = true
  else delete own.alongside
  const mediaId = own.media?.id
  const episode = own.episode ?? own.parseObject?.episode_number
  const isOnDisk = !!file.localFile && !file.remoteFile && !file.offlineCached
  keepViewersWord(file.infoHash, {
    fileHash: file.fileHash,
    mediaId,
    episodeRange: own.episodeRange,
    episode,
    season: own.season || own.parseObject?.anime_season,
    parseObject: own.parseObject,
    locked: true,
    alongside,
    failed: false
  }, { path: file.libraryPath || (isOnDisk ? file.path : file.localPath), size: Number(file.size) || 0, span: range || namedRun(episode) })
}
