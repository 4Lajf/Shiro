/**
 * "Wrong episode: get another download": what the entry does (the words and rules are wrongEpisodeCore.js, the marks
 * wrongEpisode.js). Owner 2026-11-13: "An entry in the right-click menu (not a button on every row) that reports it and takes
 * the next download." "Reports" is on this install only: nothing is sent anywhere.
 *
 *   1. each download the Library counts as that episode is marked as not being it, and paused (its files stay);
 *   2. the files the Library listed as that episode inside those downloads leave its list;
 *   3. the episode is asked for again at once, as a download by hand is, without the marked ones;
 *   4. a line says what happened.
 */
import { toast } from 'svelte-sonner'
import { pause, loadedTorrent, stagingTorrents, seedingTorrents, completedTorrents } from '@/modules/torrent.js'
import { mediaCache } from '@/modules/cache.js'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { retryGrab } from '@/modules/seasonal/grab/client.js'
import { reasonLabel } from '@/modules/seasonal/grab/reasons.js'
import { holdsEpisode } from '@/modules/anime/joinedFile.js'
import { playAnime } from '@/modals/torrent/TorrentModal.svelte'
import { libraryDiskMap, removeDiskPaths } from './diskMap.js'
import { pathInsideDownload } from './actions.js'
import { scanLibraryFolders } from './scan.js'
import { torrentHashesForEpisode } from './index.js'
import { markWrong, unmarkWrong } from './wrongEpisode.js'
import { sendWrongEpisodeReport } from './wrongEpisodeReport.js'
import { reportedLine, countsAgainLine } from './wrongEpisodeCore.js'

/** The downloads the Library counts as that episode now (a marked one is not among them): the entry is offered when there is one. */
export const downloadsOfEpisode = (mediaId, episode) => torrentHashesForEpisode(Number(mediaId), Number(episode))

const nameOfDownload = (hash) => {
  const h = String(hash || '').toLowerCase()
  const all = [loadedTorrent.value, ...(stagingTorrents.value || []), ...(seedingTorrents.value || []), ...(completedTorrents.value || [])]
  return all.find((t) => String(t?.infoHash || '').toLowerCase() === h)?.name || ''
}

/** The files the Library lists as that episode inside that download. */
function listedFilesOf (mediaId, episode, downloadName) {
  if (!downloadName) return []
  return Object.entries(libraryDiskMap.value || {})
    .filter(([path, entry]) => Number(entry?.mediaId) === Number(mediaId) && (Number(entry?.episode) === Number(episode) || holdsEpisode(entry, episode)) && pathInsideDownload(path, downloadName))
    .map(([path]) => path)
}

const tellRows = () => { try { window.dispatchEvent(new Event('fileEdit')) } catch {} }

/**
 * @param {{ mediaId: number, episode: number, hashes?: string[] }} o `hashes`: the downloads to mark; the Library's own for that
 *   episode when not given
 * @returns {Promise<'taking' | 'choose' | 'none' | null>} null when there was nothing to mark
 */
export async function reportWrongEpisode ({ mediaId, episode, hashes = null } = /** @type {any} */ ({})) {
  const show = Number(mediaId)
  const ep = Number(episode)
  const wrong = [...new Set((hashes?.length ? hashes : downloadsOfEpisode(show, ep)).map((h) => String(h || '').toLowerCase()).filter(Boolean))]
  if (!show || !Number.isFinite(ep) || !wrong.length) return null
  for (const hash of wrong) {
    const name = nameOfDownload(hash)
    const paths = listedFilesOf(show, ep, name)
    markWrong({ mediaId: show, episode: ep, hash, name, paths })
    // Also written down on the server for a later admin console (R346); the mark itself stays this install's own.
    sendWrongEpisodeReport({ hash, mediaId: show, episode: ep })
    removeDiskPaths(paths)
    try { pause(hash) } catch (error) { console.error('the wrong download could not be paused', error) }
  }
  tellRows()
  const media = mediaCache?.value?.[show] || null
  const title = `${(media && anilistClient.title(media)) || 'This show'} · Episode ${ep}`
  /** @type {'taking' | 'choose' | 'none'} */
  let outcome = 'none'
  try {
    const res = await retryGrab({ anilistId: show, episode: ep })
    if (res?.picker) {
      outcome = 'choose'
      toast.message(title, { description: `${reportedLine('choose', { downloads: wrong.length })} ${reasonLabel(res.picker.reason)}`.trim(), duration: 12_000 })
      if (media) playAnime(media, res.picker.episode, true)
      return outcome
    }
    if (res?.ok && (res.enqueued > 0 || res.matched > 0)) outcome = 'taking'
  } catch (error) {
    console.error('asking for another download failed', error)
  }
  toast[outcome === 'taking' ? 'success' : 'message'](title, { description: reportedLine(outcome, { downloads: wrong.length }), duration: 12_000 })
  return outcome
}

/**
 * The way back, from the marked download's own menu: the mark comes off and the Library looks the files up again. A download
 * started in its place stays.
 * @param {{ mediaId: number, episode: number, hash: string }} mark
 */
export async function notWrongAfterAll ({ mediaId, episode, hash }) {
  unmarkWrong({ mediaId, episode, hash })
  tellRows()
  toast.message(countsAgainLine(episode))
  try { await scanLibraryFolders() } catch {}
  return true
}
