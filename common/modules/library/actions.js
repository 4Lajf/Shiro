/**
 * Pure card-action helpers for the Library page (play/download next-episode picking, what a
 * delete removes and what it leaves). Side-effecting pieces — `playAnime`, `modal`, `COMMON.deleteFiles`,
 * `untrack` — need browser-only modules, so they stay in `LibraryPage.svelte`; this file mirrors
 * the aggregate.js/episodeMath.js split already used elsewhere in this module so the decision
 * logic is covered by the module's plain-Node selftest.
 *
 * A file can hold several catalogue episodes (anime/joinedFile.js): it counts for each of them (`heldEpisodes`).
 */
import { heldEpisodes, holdsEpisode } from '../anime/joinedFile.js'

/**
 * Episodes considered "already available" for a card: real on-disk files (`card.files`) plus
 * whatever `card.torrentEpisodes` reports (in-flight/seeding/completed torrents — see
 * `aggregate.js#buildLibraryCard`/`torrentInfoByMedia`). A torrent-only episode has no
 * playable path yet, but it's not "missing" either — `handlePlay`/`handleDownload` should treat
 * it the same as an on-disk file rather than re-triggering a search/download for it.
 *
 * Episode numbers are always coerced to Number so Set lookups stay consistent (string "2" vs 2).
 *
 * @param {{ files?: Array<{ episode?: number | string }>, torrentEpisodes?: Array<number | string> }} card
 * @returns {Set<number>}
 */
export function availableEpisodes (card) {
  const out = new Set()
  for (const f of card?.files || []) for (const ep of heldEpisodes(f)) out.add(ep)
  for (const n of card?.torrentEpisodes || []) {
    const ep = Number(n)
    if (Number.isFinite(ep) && ep > 0) out.add(ep)
  }
  return out
}

/**
 * Whether this episode has a deletable download (scanned file path and/or torrent client entry).
 * @param {{ files?: Array<{ path?: string, episode?: number | string }>, torrentEpisodes?: Array<number | string> }} card
 * @param {number | string} episode
 * @returns {boolean}
 */
export function episodeHasDownload (card, episode) {
  const ep = Number(episode)
  if (!Number.isFinite(ep) || ep < 1) return false
  if ((card?.files || []).some(f => holdsEpisode(f, ep) && f.path)) return true
  return (card?.torrentEpisodes || []).some(n => Number(n) === ep)
}

/**
 * Next episode to play: the smallest available (on-disk or torrent-tracked) episode ahead of
 * what's watched, or `watched + 1` (the next needed episode) when nothing further is available
 * yet.
 *
 * @param {{ watched?: number, files?: Array<{ episode: number }>, torrentEpisodes?: number[] }} card
 * @returns {number}
 */
export function nextPlayEpisode (card) {
  const watched = card?.watched || 0
  const available = [...availableEpisodes(card)].sort((a, b) => a - b)
  const nextAvailable = available.find(ep => ep > watched)
  return nextAvailable || watched + 1
}

/**
 * First aired-but-missing episode to fetch: the smallest episode in `(watched, aired]` that has
 * no file on disk, isn't already tracked via a torrent, and isn't saved in the offline cache.
 * Returns `null` when nothing is missing (fully caught up, or nothing has aired past what's already watched).
 *
 * @param {{ watched?: number, aired?: number, files?: Array<{ episode: number }>, torrentEpisodes?: number[] }} card
 * @param {Set<number> | null} [offlineEpisodes]
 * @returns {number|null}
 */
export function nextDownloadEpisode (card, offlineEpisodes = null) {
  const watched = card?.watched || 0
  const aired = card?.aired || 0
  const effectiveAired = aired > 0
    ? aired
    : (!card?.total && card?.media?.status === 'RELEASING' ? watched + 1 : 0)
  const available = availableEpisodes(card)
  for (let ep = watched + 1; ep <= effectiveAired; ep++) {
    if (!available.has(ep) && !offlineEpisodes?.has(ep)) return ep
  }
  return null
}

/**
 * Whether a resolved-hash entry (from `animehash.js#getId`) still references any media other
 * than `mediaId` — either the entry's own top-level `mediaId`, or (for batch releases recorded
 * per-file) any `files[]` entry's `mediaId`. An entry we couldn't look up at all is treated as
 * referencing other media (conservative): we have no evidence the hash is exclusive to this show.
 *
 * @param {{ mediaId?: number, files?: Array<{ mediaId?: number }> } | null | undefined} hashItem
 * @param {number} mediaId
 * @returns {boolean}
 */
export function hashReferencesOtherMedia (hashItem, mediaId) {
  if (!hashItem) return true
  if (hashItem.mediaId != null && hashItem.mediaId !== mediaId) return true
  if (Array.isArray(hashItem.files) && hashItem.files.some(file => file?.mediaId != null && file.mediaId !== mediaId)) return true
  return false
}

/**
 * This show's episode numbers inside one download, from its resolved-hash entry (`animehash.js#getId`): the per-file
 * records of a pack, else the entry's own episode.
 *
 * @param {{ mediaId?: number, episode?: number, files?: Array<{ mediaId?: number, episode?: number }> } | null | undefined} hashItem
 * @param {number} mediaId
 * @returns {number[]}
 */
export function hashEpisodesForMedia (hashItem, mediaId) {
  if (!hashItem) return []
  const out = new Set()
  if (Array.isArray(hashItem.files) && hashItem.files.length) {
    for (const file of hashItem.files) {
      if (file?.mediaId === mediaId) for (const ep of heldEpisodes(file)) out.add(ep)
    }
  } else if (hashItem.mediaId === mediaId && Number(hashItem.episode) > 0) {
    out.add(Number(hashItem.episode))
  }
  return [...out].sort((a, b) => a - b)
}

/**
 * Each show's episodes and downloads among the client's downloads, from their resolved-hash entries: one pass for all the
 * Library's rows. A pack counts for every show its per-file records name; a download without per-file records counts for
 * the show it was picked for.
 *
 * @param {Array<{ hash: string, item: { mediaId?: number, episode?: number, files?: Array<{ mediaId?: number, episode?: number }> } | null | undefined }>} torrents
 * @returns {Map<number, { episodes: number[], hashes: string[] }>}
 */
export function torrentInfoByMedia (torrents = []) {
  /** @type {Map<number, { episodes: Set<number>, hashes: Set<string> }>} */
  const sets = new Map()
  const add = (mediaId, hash, episode, file = null) => {
    if (!mediaId) return
    let info = sets.get(mediaId)
    if (!info) sets.set(mediaId, info = { episodes: new Set(), hashes: new Set() })
    info.hashes.add(hash)
    if (Number.isFinite(episode) && episode > 0) info.episodes.add(episode)
    // A file proved to hold several episodes counts for each of them.
    if (file) for (const ep of heldEpisodes(file)) info.episodes.add(ep)
  }
  for (const { hash, item } of torrents) {
    if (!hash || !item) continue
    if (Array.isArray(item.files) && item.files.length) {
      for (const file of item.files) add(file?.mediaId, hash, file?.episode, file)
    } else add(item.mediaId, hash, item.episode)
  }
  return new Map([...sets].map(([mediaId, info]) => [mediaId, { episodes: [...info.episodes].sort((a, b) => a - b), hashes: [...info.hashes] }]))
}

/**
 * Whether a scanned file sits inside a download: the client saves a download as a folder (or a single file) of the
 * download's name, so that name is one of the path's parts.
 *
 * @param {string} filePath
 * @param {string | undefined} downloadName
 * @returns {boolean}
 */
export function pathInsideDownload (filePath, downloadName) {
  if (!downloadName) return false
  return String(filePath || '').split(/[\\/]+/).includes(downloadName)
}

/**
 * What deleting a show's downloads (or, with `episode`, one episode's) removes and what stays.
 *
 * The client can only remove a download whole, files and all. So a download that also holds another show's files is
 * never removed for this show: it stays as it is, with this show's files in it, and the page says so. A download that
 * holds only this show goes whole; with `episode` that can take other episodes of the show along (`alsoEpisodes`),
 * which the page asks about first.
 *
 * @param {{
 *   mediaId: number,
 *   episode?: number | null,
 *   files?: Array<{ path?: string, episode?: number | string }>,
 *   torrents?: Array<{ hash: string, name?: string, item: object | null | undefined }>
 * }} input `files`: the show's scanned files; `torrents`: the downloads in question, each with its resolved-hash entry
 * @returns {{
 *   paths: string[], keptPaths: string[], removeHashes: string[], keptHashes: string[],
 *   torrentEpisodes: number[], alsoEpisodes: number[]
 * }} `torrentEpisodes`: this show's episodes in the downloads being removed
 */
/** A path's last part, compared without case (Windows paths). @param {string} path */
const fileNameOf = (path) => String(path || '').split(/[\\/]+/).pop().toLowerCase()

export function planRemoval ({ mediaId, episode = null, files = [], torrents = [] }) {
  const ep = episode == null ? null : Number(episode)
  const removeHashes = []
  const keptHashes = []
  const keptNames = []
  // The kept downloads' own file names, from their resolved-hash records: a finished download is no longer in the client
  // when Persist Files is off (the default), so its folder name is unknown, and without these its files would be deleted
  // although the question says they stay (live check 2026-11-10).
  const keptFileNames = new Set()
  const torrentEpisodes = new Set()
  for (const torrent of torrents) {
    if (!torrent?.hash) continue
    if (hashReferencesOtherMedia(torrent.item, mediaId)) {
      keptHashes.push(torrent.hash)
      if (torrent.name) keptNames.push(torrent.name)
      // Only this show's files in it: another show's "01.mkv" must not keep this show's own "01.mkv" from going.
      for (const f of torrent.item?.files || []) {
        if (f?.mediaId !== mediaId) continue
        const name = fileNameOf(f?.parseObject?.file_name || f?.seasonalFilePath || '')
        if (name) keptFileNames.add(name)
      }
    } else {
      removeHashes.push(torrent.hash)
      for (const n of hashEpisodesForMedia(torrent.item, mediaId)) torrentEpisodes.add(n)
    }
  }
  const paths = []
  const keptPaths = []
  const alsoFromFiles = new Set()
  for (const file of files) {
    if (!file?.path || (ep != null && !holdsEpisode(file, ep))) continue
    if (keptNames.some(name => pathInsideDownload(file.path, name)) || keptFileNames.has(fileNameOf(file.path))) keptPaths.push(file.path)
    else {
      paths.push(file.path)
      // A file of several episodes goes whole: asked for episode 9, the file of episodes 6 to 10 takes the other four along,
      // and the page asks about them first (`alsoEpisodes`).
      if (ep != null) for (const n of heldEpisodes(file)) alsoFromFiles.add(n)
    }
  }
  const sorted = [...torrentEpisodes].sort((a, b) => a - b)
  return {
    paths,
    keptPaths,
    removeHashes,
    keptHashes,
    torrentEpisodes: sorted,
    alsoEpisodes: ep == null ? [] : [...new Set([...sorted, ...alsoFromFiles])].filter(n => n !== ep).sort((a, b) => a - b)
  }
}

/**
 * The episodes that really went after a removal, for AutoGrab's "do not fetch this back": those whose scanned file was
 * deleted and those in a removed download. A file that could not be deleted, or one in a kept download, is not among
 * them. With `episode` only that episode is ever reported, so the others a shared download took along can be fetched
 * again; a deleted file that held several episodes reports each of them (fetching one would bring the deleted file back).
 *
 * @param {{ plan: ReturnType<typeof planRemoval>, files?: Array<{ path?: string, episode?: number | string }>, deleted?: string[], episode?: number | null }} opts
 * @returns {number[]}
 */
export function episodesGone ({ plan, files = [], deleted = [], episode = null }) {
  const ep = episode == null ? null : Number(episode)
  const gone = new Set(ep == null ? plan.torrentEpisodes : (plan.removeHashes.length ? [ep] : []))
  const deletedSet = new Set(deleted)
  for (const file of files) {
    // Every episode a deleted file held: a file of episodes 6 to 10 that is deleted takes all five with it.
    if (file?.path && deletedSet.has(file.path) && (ep == null || holdsEpisode(file, ep))) for (const n of heldEpisodes(file)) gone.add(n)
  }
  return [...gone].sort((a, b) => a - b)
}
