/**
 * How a Usenet post is downloaded, for AutoGrab (enqueue.js) and a post queued by hand from the search modal (TorrentResults.svelte,
 * port audit 9 G6): its link and the files of it that download. Pure.
 *
 * - The link: a post the release index names (`{ indexer, id }`, port audit 8 N1) downloads from the link the app builds for that
 *   site (`servedNzbUrl`, the user's own key added at fetch for that host only); a served row's own `nzbUrl` / `link` is never used.
 *   Only an installed extension's own NZB row (no served identity, not a served row) downloads from its own link.
 * - The files: the episode's files the server proved for that post, exactly as AutoGrab takes them (the /rank pick's
 *   `nzbSelectedFiles`, the served answer's `usenet.delivered.nzbSelectedFiles`), by their leaf names (`nzbSelectionByNames`). With
 *   none served, the asked episode's files read off the post's file names, as a torrent queued by hand is narrowed
 *   (`wantedEpisodeFileIndexes` with `manualDeliveryOpts`' hints; nzbManifest.js `nzbSelectionByEpisodes`), so a post that holds
 *   several episodes downloads the asked one only; names that state no episode leave the whole post.
 */
import { servedNzbIdentity, servedNzbUrl } from './usenetIndexers.js'
import { manualDeliveryOpts } from '../../torrentDelivery.js'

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
 * What a post queued by hand downloads of itself (port audit 9 G6): the server's proven files for this post and episode (the /rank
 * pick when it is this post, else the served answer when it delivered this post), else the asked episode's files by name.
 * @param {{ item: any, episode?: unknown, search?: { media?: any, episode?: unknown } | null, pick?: any, answer?: any }} o
 *   `pick`: the modal's /rank `pick`; `answer`: the episode's served answer (`releaseIndexClient` `answer(target)`)
 * @returns {{ files: string[], archive: false } | { episodes: number[], extrasTarget?: true, extrasKind?: string | null, seasonHint?: number } | null}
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
    ...(hints.extrasTarget ? { extrasTarget: /** @type {const} */ (true), extrasKind: hints.extrasKind ?? null } : {}),
    ...(Number.isInteger(seasonHint) && seasonHint > 0 ? { seasonHint } : {})
  }
}
