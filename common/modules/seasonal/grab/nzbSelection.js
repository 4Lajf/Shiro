// The app's own part of an NZB: which of its files a download keeps. nzbManifest.js is shared with the release index server and
// copied from it byte for byte (scripts/shared-with-server.json); what only the app's downloads use lives here.
import { nzbSelectedFiles, nzbSelectionByNames } from './nzbManifest.js'
import { wantedEpisodeFileIndexes } from '../../anime/episodeFromName.js'

const leafName = (/** @type {string} */ path) => String(path || '').split('/').at(-1) || ''

/**
 * The NZB indexes a post queued by hand downloads for the asked episode when the server proved none of its files
 * (nzbDelivery.js `handQueueNzbSelection`): the files whose names state that episode, read as a torrent queued by hand is narrowed
 * (`wantedEpisodeFileIndexes`, with its extras and season hints), and what `nzbSelectedFiles` keeps beside them. null means no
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
  return indexes.length ? nzbSelectedFiles(manifest, indexes) : null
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
  const keep = nzbSelectionByNames(manifest, selection)
  return { keep, refused: !keep }
}
