/**
 * "Wrong show…" in the Library: the two windows and what they do (the words and small rules are wrongShow.js; the store is
 * diskMap.js). No new window: step 1 is upstream's "Select a Series" window (modals/manager/EditorModal.svelte) with its own
 * heading and callback, step 2 the "Which episode is this?" grid (modals/episode/EpisodePickerModal.svelte) with its own callback.
 * Nothing on disk and nothing on the list sites is touched: the answer changes only where the Library lists the file.
 */
import { writable } from 'simple-store-svelte'
import { toast } from 'svelte-sonner'
import { modal } from '@/modules/navigation.js'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { libraryDiskMap, setShowByViewer, undoShowByViewer, setShowAutomatically, folderMates, matchedByViewer } from '@/modules/library/diskMap.js'
import { scanLibraryFolders } from '@/modules/library/scan.js'
import { openEpisodePicker } from '@/modals/episode/EpisodePickerModal.svelte'
import { episodePaths, fileName, titleFromPath, alsoLabel, listedLine, notOnListLine, sameEpisodeLine, WHICH_SHOW, WHICH_EPISODE, MATCHING_AGAIN, UNDO, MOVE_NOTE } from '@/modules/library/wrongShow.js'

// The search page's empty filters, as the series picker's own opener sets them (EditorModal.svelte).
const SEARCH_DEFAULTS = { format: [], format_not: [], genre: [], genre_not: [], tag: [], tag_not: [], status: [], status_not: [] }

/** Whether the Library can offer "Wrong show…" for this episode: it lists a file on this disk as it. */
export const canCorrect = (card, episode) => episodePaths(card, episode).length > 0
/** Whether a file of this episode is where the viewer put it: the menu then offers "Match automatically again". */
export const correctedByViewer = (card, episode) => episodePaths(card, episode).some((path) => matchedByViewer(path))

/** The files go back to being matched by the app, and the Library looks them up at once. @param {string[]} paths */
export const giveBackFiles = (paths) => giveBack(paths)
async function giveBack (paths) {
  if (!setShowAutomatically(paths).length) return false
  toast.message(MATCHING_AGAIN)
  // The Library's own scan, right away: it asks only about files with no remembered answer, so one question per file given back.
  try { await scanLibraryFolders() } catch {}
  return true
}

/**
 * The viewer chose "Wrong show…" on an episode of a show's Library card.
 * @param {{ card: any, episode: number, isListed?: (mediaId: number) => boolean }} o `isListed`: whether the Library has a card
 *   for that show (it has one only for shows on the viewer's lists)
 * @returns {boolean} whether the first window was opened
 */
export function startWrongShow ({ card, episode, isListed = () => true }) {
  const paths = episodePaths(card, episode)
  if (!paths.length) return false
  const path = paths[0]
  const listedUnder = card?.media ? anilistClient.title(card.media) : ''
  const search = {
    search: titleFromPath(path),
    ...structuredClone(SEARCH_DEFAULTS),
    // The window's own heading here, and the file it is about.
    fileEditHeading: WHICH_SHOW,
    fileEditNote: fileName(path),
    fileEdit: (media) => {
      modal.close(modal.FILE_EDITOR)
      if (!media?.id) return
      const mates = folderMates(path).filter((other) => !paths.includes(other))
      openEpisodePicker({
        // The grid's window asks for these two; this file is no download's, it is named by its place on disk.
        infoHash: 'library',
        fileHash: path,
        name: fileName(path),
        episode,
        mediaId: media.id,
        media,
        heading: WHICH_EPISODE,
        also: alsoLabel(mates.length, listedUnder),
        // A show on none of the viewer's lists has no card in the Library: said before the answer, and the viewer can close the
        // window and choose again. (Seen by final-audit 2026-11-12: the file left every card and no row was left to undo on.)
        // And how long the answer holds, said in the window itself (not only in a hover text).
        // And every file the answer moves: the Library can list more than one file as this episode, the heading names one.
        notes: [MOVE_NOTE, ...(isListed(Number(media.id)) ? [] : [notOnListLine(anilistClient.title(media))]), ...(paths.length > 1 ? [sameEpisodeLine(paths.slice(1).map(fileName))] : [])],
        onChoose: (choice, { also = false } = {}) => {
          const before = libraryDiskMap.value
          const changed = setShowByViewer(paths, { mediaId: choice.mediaId, episode: choice.episode, from: episode })
          const more = also && mates.length ? setShowByViewer(mates, { mediaId: choice.mediaId }) : []
          const moved = [...changed, ...more]
          if (!moved.length) return
          const after = libraryDiskMap.value
          const showName = choice.title || (Number(choice.mediaId) === Number(media.id) ? anilistClient.title(media) : '')
          // The line stays a while and carries the way back: it needs no row (a show off the lists has none).
          toast.success(listedLine({ showName, episode: choice.episode, files: moved.length }), {
            description: isListed(Number(choice.mediaId)) ? undefined : notOnListLine(showName),
            duration: 20_000,
            action: { label: UNDO, onClick: () => { undoShowByViewer(moved, before, after) } }
          })
        }
      })
    }
  }
  modal.open(modal.FILE_EDITOR, writable(search))
  return true
}

/**
 * "Match automatically again": the viewer's answer comes off this episode's files, and they are looked up at once.
 * @param {{ card: any, episode: number }} o
 * @returns {Promise<boolean>} whether a file was given back
 */
export async function matchAgain ({ card, episode }) {
  const paths = episodePaths(card, episode).filter((path) => matchedByViewer(path))
  return paths.length ? giveBack(paths) : false
}
