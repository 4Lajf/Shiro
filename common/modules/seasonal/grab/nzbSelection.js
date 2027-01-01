// App-specific NZB file selection helpers built on top of `nzbManifest.js`.
import { nzbSelectedFiles, nzbSelectionByNames } from './nzbManifest.js'
import { wantedEpisodeFileIndexes } from '../../anime/episodeFromName.js'
import { filmFiles, isNoVideoOfItsOwn } from '../../anime/filmFile.js'
import { isVideoFilePath } from '../../anime/videoFiles.js'
import { isDangerousTorrentFileName } from '../../torrentSafety.js'
import { episodeCompanions } from '../../torrentSelection.js'

const leafName = (/** @type {string} */ path) => String(path || '').split('/').at(-1) || ''
const par2Stem = (/** @type {string} */ name) => name.toLowerCase().replace(/(?:\.vol\d+[+-]\d+)?\.par2$/, '')

/**
 * A kept set narrowed to the episode, as a torrent download is (torrentSelection.js; owner 2026-11-11 "by default you should only
 * download the episode and thats it"; security audit row 7): the kept videos and the subtitle, font and audio files that belong
 * to them. Never another file of the post (an archive, a picture, a text file: the download program would unpack or keep it
 * unseen), never a file whose name is a program's (torrentSafety.js).
 * Repair files: the sets named after the whole name of a file that is handed over. Any other repair set is handed over only when
 * nothing of the post is left out: given to the download program with files missing, it would rebuild the missing files.
 * This is the same for every post, whoever posted it: owner 2026-11-12 "bring repair everywhere" took back the rule that an
 * automatic download of a post nobody vouches for went without repair data (it failed where a repair would have saved it).
 * What a repair can then put on disk is the download program's doing, in its own folder: a repair set rebuilds the files IT
 * lists, which can be more than the job names, a program included. The app takes no file from a finished job.
 * An archive-only post (its content is inside the archive) and a set that keeps no video are returned as they are.
 * @param {ReturnType<typeof import('./nzbManifest.js').nzbManifest>} manifest @param {number[] | null} keep NZB indexes
 * @returns {number[] | null}
 */
export function episodeOnlyNzbFiles (manifest, keep) {
  if (!manifest || manifest.archive || !Array.isArray(keep)) return keep
  const kept = new Set(keep)
  const files = manifest.files
  const videos = files.flatMap((file, index) => kept.has(file.nzbIndex) && !isDangerousTorrentFileName(file.path) && isVideoFilePath(file.path) ? [index] : [])
  if (!videos.length) {
    // Even when a selection has no safe video files, never let dangerous executables/scripts slip through (R9).
    const safeContent = files.filter((file) => kept.has(file.nzbIndex) && !isDangerousTorrentFileName(file.path))
    if (!safeContent.length) return null
    const safeNames = new Set(safeContent.map((file) => leafName(file.path).toLowerCase()))
    const nothingLeftOut = safeContent.length === files.length
    const out = new Set(safeContent.map((file) => file.nzbIndex))
    for (const file of manifest.par2) if (kept.has(file.nzbIndex) && (nothingLeftOut || safeNames.has(par2Stem(file.name)))) out.add(file.nzbIndex)
    return [...out].sort((a, b) => a - b)
  }
  const held = [...new Set([...videos, ...episodeCompanions(files, videos)])]
  const out = new Set(held.map((index) => files[index].nzbIndex))
  // A set named after a whole file name ("Show - 05.mkv.par2") is that file's; one named after less ("Show - 05.par2") may cover
  // anything in the post.
  const names = new Set(held.map((index) => leafName(files[index].path).toLowerCase()))
  const nothingLeftOut = held.length === files.length
  for (const file of manifest.par2) if (kept.has(file.nzbIndex) && (nothingLeftOut || names.has(par2Stem(file.name)))) out.add(file.nzbIndex)
  return [...out].sort((a, b) => a - b)
}

/**
 * The NZB indexes a post queued by hand downloads for the asked episode when the server proved none of its files
 * (nzbDelivery.js `handQueueNzbSelection`): the files whose names state that episode, read as a torrent queued by hand is narrowed
 * (`wantedEpisodeFileIndexes`, with its extras and season hints), and what belongs to them (`episodeOnlyNzbFiles`). null means no
 * opinion, the whole post: names that state no episode, or an archive-only post (its names are inside the archive). Of a film
 * (`isFilm`) a number names an extra as often: see anime/filmFile.js.
 * @param {ReturnType<typeof import('./nzbManifest.js').nzbManifest>} manifest
 * @param {{ episodes?: Array<number | string>, extrasTarget?: boolean, extrasKind?: string | null, seasonHint?: number | null, isFilm?: boolean, filmTitles?: string[] }} selection
 * @returns {number[] | null}
 */
export function nzbSelectionByEpisodes (manifest, selection) {
  if (!manifest || manifest.archive) return null
  const names = manifest.files.map((file) => leafName(file.path))
  const indexes = wantedEpisodeFileIndexes(names, selection?.episodes || [], {
    extrasTarget: selection?.extrasTarget === true,
    extrasKind: selection?.extrasKind || null,
    seasonHint: Number(selection?.seasonHint) > 0 ? Number(selection?.seasonHint) : null
  })
  // (A film whose titles are not known is told by its size only where a number would name an extra.)
  const own = selection?.isFilm === true && (indexes.length || selection.filmTitles?.length) ? filmFiles(manifest.files, indexes, selection.filmTitles) : indexes
  return own.length ? episodeOnlyNzbFiles(manifest, nzbSelectedFiles(manifest, own)) : null
}

/**
 * A whole post without the files the app never downloads (torrentSafety.js: programs, scripts, shortcuts, device names): what a
 * post handed over with no selection keeps. null when it holds none of them (the post as it is) and for an archive-only post
 * (its names are inside the archive). With a file left out, a repair set is kept only when it is named after the whole name of
 * a kept file (as in `episodeOnlyNzbFiles`): any other could rebuild what was left out.
 * @param {ReturnType<typeof import('./nzbManifest.js').nzbManifest>} manifest
 * @returns {number[] | null} NZB indexes; an empty list when nothing of the post is left
 */
export function nzbWithoutUnsafeFiles (manifest) {
  if (!manifest || manifest.archive) return null
  const safe = manifest.files.filter((file) => !isDangerousTorrentFileName(file.path))
  if (safe.length === manifest.files.length) return null
  const names = new Set(safe.map((file) => leafName(file.path).toLowerCase()))
  return [...safe, ...manifest.par2.filter((file) => names.has(par2Stem(file.name)))].map((file) => file.nzbIndex).sort((a, b) => a - b)
}

/**
 * What an AUTOMATIC download takes of a post the server proved no files for (security audit 2026-11-12: the whole post went to the
 * download program, a program file included). As a torrent taken automatically (owner 2026-11-11 "by default you should only
 * download the episode and thats it"): its videos by the NZB's own file names, the subtitle, font and audio files that belong to
 * them, and the repair sets `episodeOnlyNzbFiles` allows. A post that names no video (an archive-only post among them: what is
 * inside cannot be seen) is not taken automatically at all: null.
 * @param {ReturnType<typeof import('./nzbManifest.js').nzbManifest>} manifest
 * @returns {number[] | null}
 */
export function automaticNzbFiles (manifest, selection = null) {
  if (!manifest || manifest.archive) return null
  const safeVideos = manifest.files.filter((file) => !isDangerousTorrentFileName(file.path) && isVideoFilePath(file.path))
  if (!safeVideos.length) return null
  // When an automatic download names the target episode(s) and the NZB holds multiple videos (a season/cour pack),
  // narrow to the requested episode(s) rather than downloading the whole multi-GB pack.
  if (safeVideos.length > 1 && Array.isArray(selection?.episodes) && selection.episodes.length) {
    return nzbSelectionByEpisodes(manifest, selection)
  }
  return episodeOnlyNzbFiles(manifest, [...manifest.files, ...manifest.par2].map((file) => file.nzbIndex))
}

/**
 * Whether a post asked for by hand for one episode holds several videos and none can be told to be that episode. The download program takes
 * the whole post then; the built-in downloader saves one file as the episode, and the largest of a pack would be another one (as a torrent
 * is taken: torrentSelection.js `wantedFiles`). Openings, previews and samples beside a film are no second video, and of a film
 * (`selection.isFilm`) whose titles are not known the largest video is the film when it is at least twice the next one: what is beside it is
 * a making-of or an interview, whatever its name. Two of like size are parts or versions, and neither is the whole film for sure.
 * @param {ReturnType<typeof import('./nzbManifest.js').nzbManifest>} manifest @param {any} selection
 */
export function isEpisodeUnclear (manifest, selection) {
  if (!manifest || manifest.archive || !Array.isArray(selection?.episodes) || selection.automatic === true) return false
  if (nzbSelectionByEpisodes(manifest, selection)) return false
  const videos = manifest.files.filter(({ path }) => isVideoFilePath(path) && !isDangerousTorrentFileName(path) && !isNoVideoOfItsOwn(leafName(path)))
  const [largest = 0, next = 0] = videos.map(({ length }) => Number(length) || 0).sort((a, b) => b - a)
  return videos.length > 1 && !(selection.isFilm === true && !selection.filmTitles?.length && largest >= next * 2 && next > 0)
}

/**
 * What of a fetched NZB downloads for a caller's `selection` (the main process's `seasonal:enqueueNzb` / `seasonal:downloadNzbDirect`):
 * - none: the whole post, without the files the app never downloads (`nzbWithoutUnsafeFiles`); `refused` when nothing else is in it;
 * - an automatic download with no proven files (`{ automatic: true, episodes? }`): `automaticNzbFiles`; a post that names no video (or a multi-video pack not matching `episodes`) is `refused`;
 * - the asked episode (`{ episodes }`, a hand queue the server proved no files for): `nzbSelectionByEpisodes`, else the whole post
 *   without the files the app never downloads;
 * - the proven files by name (`{ files }` / `{ archive }`): `nzbSelectionByNames`; a post that no longer holds them is `refused`.
 * @param {ReturnType<typeof import('./nzbManifest.js').nzbManifest>} manifest @param {any} selection
 * @returns {{ keep: number[] | null, refused: boolean }}
 */
export function nzbSelectionFor (manifest, selection) {
  const whole = () => { const keep = nzbWithoutUnsafeFiles(manifest); return { keep, refused: Array.isArray(keep) && !keep.length } }
  if (!selection || typeof selection !== 'object') return whole()
  if (selection.automatic === true) { const keep = automaticNzbFiles(manifest, selection); return { keep, refused: !keep } }
  if (Array.isArray(selection.episodes)) { const keep = nzbSelectionByEpisodes(manifest, selection); return keep ? { keep, refused: false } : whole() }
  const keep = episodeOnlyNzbFiles(manifest, nzbSelectionByNames(manifest, selection))
  return { keep, refused: !keep }
}
