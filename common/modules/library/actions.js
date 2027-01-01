/**
 * Pure card-action helpers for the Library page (play/download next-episode picking, what a
 * delete removes and what it leaves). Side-effecting pieces — `playAnime`, `modal`, `COMMON.deleteFiles`,
 * `untrack` — need browser-only modules, so they stay in `LibraryPage.svelte`; this file mirrors
 * the aggregate.js/episodeMath.js split already used elsewhere in this module so the decision
 * logic is covered by the module's plain-Node selftest.
 *
 * A file can hold several catalogue episodes (anime/joinedFile.js): it counts for each of them (`heldEpisodes`).
 */
import { heldEpisodes, holdsEpisode, episodeNumber } from '../anime/joinedFile.js'
import { episodeToGoOnWith, hasEpisodeZero } from '../anime/nextEpisode.js'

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
    const ep = episodeNumber(n)
    if (ep != null) out.add(ep)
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
  const ep = episodeNumber(episode)
  if (ep == null) return false
  if ((card?.files || []).some(f => holdsEpisode(f, ep) && f.path)) return true
  return (card?.torrentEpisodes || []).some(n => Number(n) === ep)
}

/**
 * Next episode to play: the smallest available (on-disk or torrent-tracked) episode ahead of
 * what's watched, or the episode to go on with (anime/nextEpisode.js) when nothing further is available
 * yet.
 *
 * @param {{ watched?: number, files?: Array<{ episode: number }>, torrentEpisodes?: number[] }} card
 * @returns {number}
 */
export function nextPlayEpisode (card) {
  const next = episodeToGoOnWith(card?.watched, hasEpisodeZero(card?.media?.id))
  const available = [...availableEpisodes(card)].filter(Number.isInteger).sort((a, b) => a - b)
  return available.find(ep => ep >= next) ?? next
}

/**
 * First aired-but-missing episode to fetch: the smallest one not watched yet that has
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
  const isZero = hasEpisodeZero(card?.media?.id)
  for (let ep = episodeToGoOnWith(watched, isZero); ep < episodeToGoOnWith(effectiveAired, isZero); ep++) {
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
  } else if (hashItem.mediaId === mediaId && episodeNumber(hashItem.episode) != null) {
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
    if (Number.isFinite(episode) && episode >= 0) info.episodes.add(episode)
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
 * A part of a path as it is compared: with the characters a file system refuses as the client writes them (`_`: client/lib/torrentFiles.js
 * `sanitizeWebTorrentPath`), and without what it or Windows leaves out (control characters, dots and spaces at the end).
 * @param {unknown} name
 */
// eslint-disable-next-line no-control-regex
const diskName = (name) => String(name || '').replace(/[<>:"/\\|?*]/g, '_').replace(/[\u0000-\u001F]/g, '').replace(/[. ]+$/, '')

/**
 * Whether a scanned file sits inside a download: the client saves a download as a folder (or a single file) of the
 * download's name, so that name is one of the path's parts. A download listed from its saved entry has its name as it was given
 * ("Re:Zero + Other"), its folder the one it was saved under ("Re_Zero + Other").
 *
 * @param {string} filePath
 * @param {string | undefined} downloadName
 * @returns {boolean}
 */
export function pathInsideDownload (filePath, downloadName) {
  const name = diskName(downloadName)
  if (!name) return false
  return String(filePath || '').split(/[\\/]+/).some((part) => diskName(part) === name)
}

/**
 * What deleting a show's downloads (or, with `episode`, one episode's) removes and what stays.
 *
 * The client can only remove a download whole, files and all. So a download that also holds another show's files is
 * never removed for this show: it stays as it is, with this show's files in it, and the page says so. A download that
 * holds only this show goes whole; with `episode` that can take other episodes of the show along (`alsoEpisodes`),
 * which the page asks about first. What the Library lists inside a download counts beside its record: a file listed under another
 * show keeps the download as a shared one, and one whose match is only a guess keeps it too, with the files in it.
 *
 * @param {{
 *   mediaId: number,
 *   episode?: number | null,
 *   files?: Array<{ path?: string, episode?: number | string }>,
 *   torrents?: Array<{ hash: string, name?: string, bytes?: number, whole?: boolean, item: object | null | undefined }>,
 *   others?: string[]
 * }} input `files`: the show's scanned files; `torrents`: the downloads in question, each with its resolved-hash entry and what it
 *   takes on disk (`whole`: only its full size is known, which a pack taken in part does not take); `others`: the scanned files listed under other shows
 * @returns {{
 *   paths: string[], keptPaths: string[], unsurePaths: string[], removeHashes: string[], keptHashes: string[],
 *   torrentEpisodes: number[], alsoEpisodes: number[], downloadBytes: number
 * }} `torrentEpisodes`: this show's episodes in the downloads being removed; `downloadBytes`: what those downloads take on disk
 *   beside `paths` (all of it where the folders are not scanned, as on a phone); `unsurePaths`: files whose match is only a guess
 *   (scanMemory.js), which stay: they may be another show's or another episode
 */
/** A path's last part, compared without case (Windows paths). @param {string} path */
const fileNameOf = (path) => diskName(String(path || '').split(/[\\/]+/).pop()).toLowerCase()

export function planRemoval ({ mediaId, episode = null, files = [], torrents = [], others = [] }) {
  const ep = episode == null ? null : Number(episode)
  const removeHashes = []
  const keptHashes = []
  const keptNames = []
  const unsureNames = []
  const removed = []
  // The kept downloads' own file names, from their resolved-hash records: a finished download is no longer in the client
  // when Persist Files is off (the default), so its folder name is unknown, and without these its files would be deleted
  // although the question says they stay (live check 2026-11-10).
  const keptFileNames = new Set()
  const torrentEpisodes = new Set()
  for (const torrent of torrents) {
    if (!torrent?.hash) continue
    if (hashReferencesOtherMedia(torrent.item, mediaId) || others.some(path => pathInsideDownload(path, torrent.name))) {
      keptHashes.push(torrent.hash)
      if (torrent.name) keptNames.push(torrent.name)
      // Only this show's files in it: another show's "01.mkv" must not keep this show's own "01.mkv" from going.
      for (const f of torrent.item?.files || []) {
        if (f?.mediaId !== mediaId) continue
        const name = fileNameOf(f?.parseObject?.file_name || f?.seasonalFilePath || '')
        if (name) keptFileNames.add(name)
      }
    } else if (files.some(file => file?.unsure && pathInsideDownload(file.path, torrent.name))) {
      unsureNames.push(torrent.name)
    } else {
      removeHashes.push(torrent.hash)
      removed.push(torrent)
      for (const n of hashEpisodesForMedia(torrent.item, mediaId)) torrentEpisodes.add(n)
    }
  }
  const paths = []
  const keptPaths = []
  const unsurePaths = []
  const alsoFromFiles = new Set()
  for (const file of files) {
    if (!file?.path) continue
    if (ep != null && !holdsEpisode(file, ep)) {
      // Another episode's file in a download that goes whole goes with it, whatever the download's record says it holds.
      if (removed.some(torrent => pathInsideDownload(file.path, torrent.name))) for (const n of heldEpisodes(file)) alsoFromFiles.add(n)
      continue
    }
    if (file.unsure || unsureNames.some(name => pathInsideDownload(file.path, name))) unsurePaths.push(file.path)
    else if (keptNames.some(name => pathInsideDownload(file.path, name)) || keptFileNames.has(fileNameOf(file.path))) keptPaths.push(file.path)
    else {
      paths.push(file.path)
      // A file of several episodes goes whole: asked for episode 9, the file of episodes 6 to 10 takes the other four along,
      // and the page asks about them first (`alsoEpisodes`).
      if (ep != null) for (const n of heldEpisodes(file)) alsoFromFiles.add(n)
    }
  }
  const sorted = [...torrentEpisodes].sort((a, b) => a - b)
  const downloadBytes = removed.reduce((sum, { name, bytes, whole }) => {
    const scanned = pathBytes(files, paths.filter(path => !name || pathInsideDownload(path, name)))
    return sum + (whole && scanned ? 0 : Math.max(0, (Number(bytes) || 0) - scanned))
  }, 0)
  return {
    paths,
    keptPaths,
    unsurePaths,
    removeHashes,
    keptHashes,
    torrentEpisodes: sorted,
    alsoEpisodes: ep == null ? [] : [...new Set([...sorted, ...alsoFromFiles])].filter(n => n !== ep).sort((a, b) => a - b),
    downloadBytes
  }
}

/** The size of these of the show's files. @param {Array<{ path?: string, size?: number }>} files @param {string[]} paths */
const pathBytes = (files, paths) => paths.reduce((sum, path) => sum + (Number(files.find(file => file?.path === path)?.size) || 0), 0)

/**
 * What the question before a delete of several shows says: every show something is removed of, with all that goes, its files and
 * its downloads, and what stays in downloads shared with another show.
 *
 * @param {Array<{ title: string, card: { files?: Array<{ path?: string, size?: number }> }, plan: ReturnType<typeof planRemoval> }>} plans
 * @returns {{ shows: Array<{ title: string, bytes: number }>, keptBytes: number }}
 */
export function deleteQuestion (plans) {
  return {
    shows: plans.filter(({ plan }) => plan.paths.length || plan.removeHashes.length)
      .map(({ title, card, plan }) => ({ title, bytes: pathBytes(card.files || [], plan.paths) + plan.downloadBytes })),
    keptBytes: plans.reduce((sum, { card, plan }) => sum + pathBytes(card.files || [], plan.keptPaths), 0)
  }
}

/**
 * What a carried-out removal freed: the files that went, and the downloads when they were removed.
 * @param {{ plan: ReturnType<typeof planRemoval>, files?: Array<{ path?: string, size?: number }>, deleted?: string[], removeHashes?: string[] }} o
 */
export function freedBytes ({ plan, files = [], deleted = [], removeHashes = [] }) {
  const went = new Set(deleted)
  return pathBytes(files, plan.paths.filter(path => went.has(path))) + (removeHashes.length ? plan.downloadBytes : 0)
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

/**
 * What goes on after a removal's files were deleted: the downloads to remove, and the episodes to mark "do not fetch this back".
 * With a file on a drive that is not connected (`not-connected`, electron/src/main/libraryFs.js) the show's files are still there:
 * its downloads stay until the delete is asked for again with the drive back. Only the episodes whose files did go are marked, and
 * not one that a file on the drive that is away holds too.
 *
 * @param {{ plan: ReturnType<typeof planRemoval>, files?: Array<{ path?: string, episode?: number | string }>, deleted?: string[], failed?: Array<{ path: string, code?: string }>, episode?: number | null }} opts
 * @returns {{ removeHashes: string[], episodes: number[] }}
 */
export function removalAfterDelete ({ plan, files = [], deleted = [], failed = [], episode = null }) {
  const away = new Set(failed.filter((f) => f?.code === 'not-connected').map((f) => f.path))
  const own = new Set(plan.paths)
  if (plan.paths.some((path) => away.has(path))) {
    const kept = new Set(files.filter((file) => away.has(file?.path)).flatMap((file) => heldEpisodes(file)))
    const went = episodesGone({ plan: { ...plan, torrentEpisodes: [], removeHashes: [] }, files, deleted: deleted.filter((path) => own.has(path)), episode })
    return { removeHashes: [], episodes: went.filter((n) => !kept.has(n)) }
  }
  return { removeHashes: plan.removeHashes, episodes: episodesGone({ plan, files, deleted: deleted.filter((path) => own.has(path)), episode }) }
}
