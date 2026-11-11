// The app's own part of an NZB: which of its files a download keeps. nzbManifest.js is shared with the release index server and
// copied from it byte for byte (scripts/shared-with-server.json); what only the app's downloads use lives here.
import { nzbSelectedFiles, nzbSelectionByNames } from './nzbManifest.js'
import { wantedEpisodeFileIndexes } from '../../anime/episodeFromName.js'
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
 * An archive-only post (its content is inside the archive) and a set that keeps no video are returned as they are.
 * @param {ReturnType<typeof import('./nzbManifest.js').nzbManifest>} manifest @param {number[] | null} keep NZB indexes
 * @returns {number[] | null}
 */
export function episodeOnlyNzbFiles (manifest, keep) {
  if (!manifest || manifest.archive || !Array.isArray(keep)) return keep
  const kept = new Set(keep)
  const files = manifest.files
  const videos = files.flatMap((file, index) => kept.has(file.nzbIndex) && !isDangerousTorrentFileName(file.path) && isVideoFilePath(file.path) ? [index] : [])
  if (!videos.length) return keep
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
 * opinion, the whole post: names that state no episode, or an archive-only post (its names are inside the archive).
 * @param {ReturnType<typeof import('./nzbManifest.js').nzbManifest>} manifest
 * @param {{ episodes?: Array<number | string>, extrasTarget?: boolean, extrasKind?: string | null, seasonHint?: number | null }} selection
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
  return indexes.length ? episodeOnlyNzbFiles(manifest, nzbSelectedFiles(manifest, indexes)) : null
}

/**
 * Whether a served Usenet post is vouched for: its torrent twin carries Nyaa's trusted flag or is listed on SeaDex. A group the
 * viewer trusts by name is a name anyone can post under, and does not count.
 * @param {{ trusted?: boolean, trustedBy?: string | null, seadex?: boolean } | null | undefined} post the served row or item
 */
export function vouchedForPost (post) {
  if (post?.seadex === true || post?.trustedBy === 'tracker' || post?.trustedBy === 'seadex') return true
  return post?.trustedBy === undefined && post?.trusted === true
}

/**
 * The files of a post without its repair data (PAR2): what an automatic download of a post nobody vouches for is handed
 * (coordinator decision 2026-11-11 on security audit row 7). A repair set can make the download program rebuild a file that
 * is not in the NZB at all, a program included; without it a post with missing articles fails instead of repairing.
 * @param {ReturnType<typeof import('./nzbManifest.js').nzbManifest>} manifest
 * @returns {number[]} NZB indexes of the post's own files; none when the post is only repair data
 */
export function withoutRepairFiles (manifest) {
  return manifest ? manifest.files.map((file) => file.nzbIndex).sort((a, b) => a - b) : []
}

/**
 * What of a fetched NZB downloads for a caller's `selection` (the main process's `seasonal:enqueueNzb` / `seasonal:downloadNzbDirect`):
 * - none: the whole post (`keep: null`);
 * - the asked episode (`{ episodes }`, a hand queue the server proved no files for): `nzbSelectionByEpisodes`, else the whole post;
 * - the proven files by name (`{ files }` / `{ archive }`): `nzbSelectionByNames`; a post that no longer holds them is `refused`.
 * @param {ReturnType<typeof import('./nzbManifest.js').nzbManifest>} manifest @param {any} selection
 * @returns {{ keep: number[] | null, refused: boolean }}
 */
export function nzbSelectionFor (manifest, selection) {
  if (!selection || typeof selection !== 'object') return { keep: null, refused: false }
  if (Array.isArray(selection.episodes)) return { keep: nzbSelectionByEpisodes(manifest, selection), refused: false }
  const keep = episodeOnlyNzbFiles(manifest, nzbSelectionByNames(manifest, selection))
  return { keep, refused: !keep }
}
