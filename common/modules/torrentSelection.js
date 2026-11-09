/**
 * Which files of a torrent download. The one set of rules: the torrent worker applies it (`applySelection` in
 * client/core/webtorrent.js is the only caller of select/deselect), and a download that is not loaded is described from its saved
 * entry with the same functions.
 *
 * A torrent's wanted files come from what the viewer asked of it:
 * - the episodes or proven files it was queued for (`intents`, torrentDelivery.js);
 * - the files the viewer played or asked to play from it (`played`);
 * - every video, when it was queued with no episode named, or played with "Streamed Download" off;
 * - never a file the viewer dropped, never a dangerous file (torrentSafety.js).
 * A torrent that was only ever played (`streamOnly`) wants just the played files: watching one episode of a pack never turns into
 * downloading the pack.
 *
 * What is selected right now is the wanted files, narrowed by state: nothing while paused or waiting behind a higher priority, and
 * with "Streamed Download" on only the file being watched until that file is whole.
 *
 * Pure (no worker, no renderer state).
 */
import { isVideoFilePath } from './anime/videoFiles.js'
import { intentFileSelection } from './torrentDelivery.js'
import { dangerousTorrentFileIndexes } from './torrentSafety.js'

/** @param {any} file */
const pathOf = (file) => String(file?.path || file?.name || '')

/** @param {unknown} values @returns {number[]} whole, non-negative indexes */
function indexList (values) {
  const list = values == null || typeof values[Symbol.iterator] !== 'function' ? [] : [...values]
  return [...new Set(list.map(Number).filter((index) => Number.isInteger(index) && index >= 0))]
}

/**
 * The video files a torrent is wanted for.
 * @param {any[]} files the torrent's files, in its own order
 * @param {{ intents?: any[], played?: Iterable<number>, dropped?: Iterable<number>, streamOnly?: boolean, streamedDownload?: boolean }} [record]
 * @returns {{ wanted: Set<number>, whole: boolean, wholePackFallback: boolean, usedFileIndexHint: boolean, hintStatuses: string[] }}
 *   `whole`: every video is wanted because none was named. `wholePackFallback`: an episode was named and no file matched it, so
 *   every video is taken rather than none (the download list says so and asks which file it is).
 */
export function wantedFiles (files, record = {}) {
  const list = Array.isArray(files) ? files : []
  const refused = new Set(dangerousTorrentFileIndexes(list))
  const videos = list.flatMap((file, index) => file && !file._destroyed && !refused.has(index) && isVideoFilePath(pathOf(file)) ? [index] : [])
  const isVideo = new Set(videos)
  const intents = Array.isArray(record.intents) ? record.intents : []
  const wanted = new Set()
  const hintStatuses = []
  let usedFileIndexHint = false
  let wholePackFallback = false
  let fallbackToVideos = false
  for (const intent of intents) {
    // The server's proven files when the request carries them (still at their index and path), else the episodes by file name.
    const selection = intentFileSelection(list, intent)
    if (selection.fileIndexHintStatus !== 'absent') hintStatuses.push(selection.fileIndexHintStatus)
    if (selection.usedFileIndexHint) usedFileIndexHint = true
    const matches = selection.selectedFileIndexes.filter((index) => isVideo.has(index))
    if (!matches.length) {
      // Nothing of this one request matched. Another request's file never stands in for it; the videos are taken instead, since
      // a queued download that selects nothing never finishes.
      if ((intent?.wantedEpisodes?.length || intent?.fileIndexHints?.length) && videos.length) {
        fallbackToVideos = true
        if (videos.length > 1) wholePackFallback = true
      }
      continue
    }
    for (const index of matches) wanted.add(index)
  }
  const whole = !intents.length && !(record.streamOnly && record.streamedDownload)
  if (whole || fallbackToVideos) for (const index of videos) wanted.add(index)
  for (const index of indexList(record.played)) if (isVideo.has(index)) wanted.add(index)
  // A dropped row is the viewer's decision about that one file, whatever asked for it.
  for (const index of indexList(record.dropped)) wanted.delete(index)
  return { wanted, whole, wholePackFallback, usedFileIndexHint, hintStatuses: [...new Set(hintStatuses)] }
}

/**
 * Every file a download ends up holding: its wanted videos and, beside them, the small files that carry no episode number (fonts,
 * subtitles). Nothing when no video is wanted; every safe file of a torrent that has no video at all.
 * @param {any[]} files @param {Iterable<number>} wanted
 * @returns {Set<number>}
 */
export function deliveredFiles (files, wanted) {
  const list = Array.isArray(files) ? files : []
  const refused = new Set(dangerousTorrentFileIndexes(list))
  const keep = new Set(indexList(wanted))
  const live = list.flatMap((file, index) => file && !file._destroyed && !refused.has(index) ? [index] : [])
  const hasVideo = live.some((index) => isVideoFilePath(pathOf(list[index])))
  if (hasVideo && !live.some((index) => keep.has(index))) return new Set()
  return new Set(live.filter((index) => keep.has(index) || !isVideoFilePath(pathOf(list[index]))))
}

/**
 * The files to select right now.
 * @param {any[]} files @param {Iterable<number>} wanted `wantedFiles(...).wanted`
 * @param {{ paused?: boolean, held?: boolean, current?: boolean, streamedDownload?: boolean, watchedIndex?: number, watching?: boolean }} [state]
 *   `paused`: the viewer paused it. `held`: a higher-priority download goes first. `current`: it is loaded in the player.
 *   `watchedIndex`: the file of this torrent being watched, else -1. `watching`: a watched file, of any torrent, is not whole yet.
 * @returns {Set<number>}
 */
export function selectedFiles (files, wanted, state = {}) {
  const watched = Number.isInteger(state.watchedIndex) && state.watchedIndex >= 0 ? state.watchedIndex : -1
  if (state.paused) return new Set()
  // The watched file gets the whole connection until it is complete.
  if (state.streamedDownload && state.watching) return watched >= 0 ? new Set([watched]) : new Set()
  if (!state.current && state.held) return new Set()
  // Loaded in the player with nothing chosen to watch yet: wait for the choice.
  if (state.current && state.streamedDownload && watched < 0) return new Set()
  const selected = deliveredFiles(files, wanted)
  if (watched >= 0) selected.add(watched)
  return selected
}

/**
 * How far a download is, over the files it is wanted for (`deliveredFiles`), not over the torrent: WebTorrent calls a torrent done
 * only when every file is, so a pack taken for one episode would never finish.
 * @param {Array<{ length?: number, downloaded?: number, done?: boolean }>} files @param {Iterable<number>} wanted
 * @returns {{ size: number, downloaded: number, progress: number, done: boolean }}
 */
export function wantedProgress (files, wanted) {
  const list = Array.isArray(files) ? files : []
  const delivered = [...deliveredFiles(list, wanted)]
  let size = 0
  let downloaded = 0
  let done = delivered.length > 0
  for (const index of delivered) {
    const file = list[index]
    const length = Number(file?.length) || 0
    size += length
    downloaded += file?.done ? length : Math.min(length, Math.max(0, Number(file?.downloaded) || 0))
    if (!file?.done) done = false
  }
  return { size, downloaded, progress: done ? 1 : size > 0 ? Math.min(downloaded / size, 0.999) : 0, done }
}

/**
 * A saved torrent's files with how much of each is held, read off its saved piece map: the same shape `wantedProgress` takes from
 * a loaded torrent.
 * @param {{ files?: any[], pieceLength?: number, length?: number, pieces?: any[], _bitfield?: ArrayBufferLike | ArrayLike<number> }} entry
 */
export function savedFiles (entry) {
  const files = Array.isArray(entry?.files) ? entry.files : []
  const pieceLength = Number(entry?.pieceLength) || 0
  const pieceCount = entry?.pieces?.length || 0
  const total = Number(entry?.length) || 0
  const bits = entry?._bitfield ? new Uint8Array(entry._bitfield) : null
  const has = (piece) => !!bits && !!(bits[piece >> 3] & (1 << (7 - (piece & 7))))
  return files.map((file) => {
    const length = Number(file?.length) || 0
    const offset = Number(file?.offset) || 0
    if (!length) return { path: file?.path, name: file?.name, length, offset, downloaded: 0, done: true }
    if (!pieceLength || !pieceCount) return { path: file?.path, name: file?.name, length, offset, downloaded: 0, done: false }
    const first = Math.floor(offset / pieceLength)
    const last = Math.floor((offset + length - 1) / pieceLength)
    let downloaded = 0
    let done = true
    for (let piece = first; piece <= last; piece++) {
      if (!has(piece)) { done = false; continue }
      const from = Math.max(offset, piece * pieceLength)
      const to = Math.min(offset + length, piece === pieceCount - 1 ? total : (piece + 1) * pieceLength)
      downloaded += Math.max(0, to - from)
    }
    return { path: file?.path, name: file?.name, length, offset, downloaded, done }
  })
}
