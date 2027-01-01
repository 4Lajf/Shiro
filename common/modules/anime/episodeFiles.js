import { playableTest } from '@/modules/anime/videoFiles.js'
import { episodeFromFileName } from '@/modules/anime/episodeFromName.js'

/**
 * @typedef {object} EpisodeFileRow
 * @property {number} index position in the torrent's own file list — what `drop_episode` takes
 * @property {string} name base name, no directories
 * @property {number | null} episode
 * @property {number} size
 * @property {number} downloaded
 * @property {number} progress 0–1, derived from bytes; see the note on `done`
 * @property {boolean} done the client's own per-file flag
 * @property {boolean} wanted whether this file is one the torrent was staged for
 * @property {string} fileHash identity `animehash` keys per-file episode mappings by, so a row
 *   can be re-pointed at a different episode; `''` when the caller supplied no resolver
 * @property {string} [localPath] where the file is, or will be, on this disk: what the viewer says of it is kept in the Library too
 */

/**
 * What is actually being downloaded out of a torrent, one row per video file.
 *
 * The tracked unit a viewer cares about is an episode, not a torrent. A batch is not one
 * opaque twelve-episode blob — the worker already narrows the fetch to the wanted
 * files — and a single bar over the pack hides that, reading as "downloading 12 episodes"
 * when eleven of them were never selected.
 *
 * Lives in `common/` rather than in the worker because it is the part worth testing: the
 * worker half is an interval and a message handler, and this is the transform that decides
 * what the download list claims.
 *
 * Three details that are easy to get wrong:
 *
 * - **`done` comes from the client, never from `progress`.** WebTorrent sets `File.done` from
 *   the file's own `done` event. Piece boundaries straddle files, so a file's byte range can
 *   read 100% while its last piece is still in flight — good enough for a bar, never good
 *   enough to tell someone their episode is ready to play.
 * - **Unwanted files are still listed**, marked `wanted: false`. Dropping them would make a
 *   twelve-file pack look like a one-file torrent and hide why the swarm total is so large.
 * - **`keep` is the staged intent, not the live piece selection.** Selection is emptied
 *   wholesale while a torrent is paused for priority and narrowed to one file during streamed
 *   playback, and files share boundary pieces, so deselecting a neighbour truncates the
 *   selection of a file nobody deselected. A list built from it would show episodes dropping
 *   out of their own download whenever something else took the bandwidth.
 *
 * @param {{ path?: string, name?: string, length?: number, downloaded?: number, done?: boolean, _destroyed?: boolean }[]} files
 * @param {{ keep?: Set<number> | null, extrasTarget?: boolean, fileHash?: (file: any) => string, localPath?: (file: any) => string | null | undefined }} [opts]
 *   `keep` absent means the whole torrent is the unit — a manual add, or a session restored
 *   without a wanted list. `fileHash` is injected rather than computed here because the hash
 *   is a client-side derivation and this module is shared; the worker passes the same
 *   `fileHashFor` the published file list uses, so the two agree by construction.
 * @returns {EpisodeFileRow[]}
 */
export function describeEpisodeFiles (files, opts = {}) {
  if (!Array.isArray(files)) return []
  const keep = opts.keep instanceof Set ? opts.keep : null
  const hashFor = typeof opts.fileHash === 'function' ? opts.fileHash : () => ''
  /** @type {EpisodeFileRow[]} */
  const rows = []
  const isVideo = playableTest(files)
  files.forEach((file, index) => {
    if (!file || file._destroyed) return
    const path = file.path || file.name || ''
    if (!isVideo(file)) return
    const size = Number(file.length) || 0
    const localPath = opts.localPath?.(file)
    const downloaded = Math.max(0, Number(file.downloaded) || 0)
    rows.push({
      index,
      name: path.split(/[\\/]/).pop() || path,
      episode: episodeFromFileName(path, { allowContentExtras: !!opts.extrasTarget }),
      size,
      downloaded,
      // Not `File.progress`: it divides by length with no guard, and a zero-length file in a
      // pack would put a NaN through the bridge and into the bar.
      progress: size > 0 ? Math.min(1, downloaded / size) : 1,
      done: file.done === true,
      wanted: keep ? keep.has(index) : true,
      fileHash: hashFor(file) || '',
      ...(localPath ? { localPath } : {})
    })
  })
  return rows
}
