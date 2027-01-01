/**
 * How a Usenet post is downloaded, for AutoGrab (enqueue.js) and a post queued by hand from the search modal (ReleaseSearch.svelte):
 * its link and the files of it that download. Pure.
 *
 * - The link: a post the release index names (`{ indexer, id }`) downloads from the link the app builds for that
 *   site (`servedNzbUrl`, the user's own key added at fetch for that host only); a served row's own `nzbUrl` / `link` is never used.
 *   Only an installed extension's own NZB row (no served identity, not a served row) downloads from its own link.
 * - The files: the episode's files the server proved for that post, exactly as AutoGrab takes them (the /rank pick's
 *   `nzbSelectedFiles`, the served answer's `usenet.delivered.nzbSelectedFiles`), by their leaf names (`nzbSelectionByNames`). With
 *   none served, the asked episode's files read off the post's file names, as a torrent queued by hand is narrowed
 *   (`wantedEpisodeFileIndexes` with `manualDeliveryOpts`' hints; nzbSelection.js `nzbSelectionByEpisodes`), so a post that holds
 *   several episodes downloads the asked one only; names that state no episode leave the whole post.
 */
import { servedNzbIdentity, servedNzbUrl } from './usenetIndexers.js'
import { manualDeliveryOpts } from '../../torrentDelivery.js'
import { filmMark, isFilm } from '../../anime/filmFile.js'
import { catalogueSpan } from '../../anime/joinedFile.js'
import { isVideoFilePath } from '../../anime/videoFiles.js'

/** A row the index served (a /rank row, an episode-file row): it never downloads from a link of its own. @param {any} item */
const servedRow = (item) => !!(item?.served || item?.releaseIndex || item?.nzb)

/**
 * The link a post downloads from: the one the app builds for a served post (`servedNzbUrl`, '' without the user's key for that
 * site); an extension's own row keeps its own. '' when there is none.
 * @param {any} item a search row, a modal row or an AutoGrab item
 * @param {any} usenet `settings.seasonal.usenet`
 */
export function nzbDownloadUrl (item, usenet) {
  const post = servedNzbIdentity(item?.nzb)
  if (post) return servedNzbUrl(post, usenet)
  if (servedRow(item)) return ''
  return String(item?.nzbUrl || item?.link || '')
}

/**
 * The served NZB selection by its files' leaf names (`nzbManifest.js` `nzbSelectionByNames`), when the server named every file; else
 * none.
 * @param {Array<{ index?: number, path?: string | null } | string> | null | undefined} selectedFiles
 * @returns {{ files: string[], archive: false } | null}
 */
export function servedNzbSelection (selectedFiles) {
  const names = (Array.isArray(selectedFiles) ? selectedFiles : [])
    .map((f) => String((typeof f === 'string' ? f : f?.path ?? /** @type {any} */ (f)?.name) || '').split('/').at(-1) || '')
  return names.length && names.every(Boolean) ? { files: names, archive: false } : null
}

/**
 * What the one video the server proved for a Usenet post holds, in catalogue episodes (5.28; as the torrent path keeps it,
 * torrentDelivery.js `rowDeliveryStage`): the server states it on that proven file (`joined`, answer-detail.mjs) and the span
 * is made from it and the asked episode (joinedFile.js `catalogueSpan`). null when the server proved no video, more than one, or
 * says nothing of what the file holds: the file is then one episode, as before.
 * @param {Array<{ path?: string | null, joined?: any } | string> | null | undefined} selectedFiles the server's proven files
 * @param {unknown} episode the catalogue episode the post was taken for
 * @returns {{ first: number, last: number } | null}
 */
export function servedNzbSpan (selectedFiles, episode) {
  const videos = (Array.isArray(selectedFiles) ? selectedFiles : [])
    .filter((f) => f && typeof f === 'object' && isVideoFilePath(String(f.path || '')))
  return videos.length === 1 ? catalogueSpan(/** @type {any} */ (videos[0]).joined, episode) : null
}

/**
 * What a post queued by hand downloads of itself: the server's proven files for this post and episode (the /rank
 * pick when it is this post, else the served answer when it delivered this post), else the asked episode's files by name.
 * @param {{ item: any, episode?: unknown, search?: { media?: any, episode?: unknown } | null, pick?: any, answer?: any }} o
 *   `pick`: the modal's /rank `pick`; `answer`: the episode's served answer (`releaseIndexClient` `answer(target)`)
 * @returns {{ files: string[], archive: false } | { episodes: number[], isFilm?: boolean, filmTitles?: string[], extrasTarget?: true, extrasKind?: string | null, seasonHint?: number } | null}
 */
export function handQueueNzbSelection ({ item, episode, search = null, pick = null, answer = null }) {
  const post = servedNzbIdentity(item?.nzb)
  const same = (/** @type {any} */ nzb) => { const other = servedNzbIdentity(nzb); return !!post && !!other && other.indexer === post.indexer && other.id === post.id }
  if (pick && (pick.via === 'usenet' || pick.kind === 'nzb') && same(pick.nzb)) {
    const served = servedNzbSelection(pick.nzbSelectedFiles || pick.files)
    if (served) return served
  }
  if (answer?.delivered?.via === 'usenet' && same(answer.usenet?.delivered?.nzb)) {
    const served = servedNzbSelection(answer.usenet.delivered.nzbSelectedFiles)
    if (served) return served
  }
  const ep = Number(episode)
  if (episode == null || episode === '' || !Number.isInteger(ep) || ep < 0) return null
  const hints = manualDeliveryOpts(search, undefined) || {}
  const seasonHint = Number(hints.seasonHint)
  return {
    episodes: [ep],
    ...(isFilm(search?.media) ? filmMark(search?.media) : {}),
    ...(hints.extrasTarget ? { extrasTarget: /** @type {const} */ (true), extrasKind: hints.extrasKind ?? null } : {}),
    ...(Number.isInteger(seasonHint) && seasonHint > 0 ? { seasonHint } : {})
  }
}
