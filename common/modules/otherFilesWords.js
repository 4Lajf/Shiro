/**
 * The words of a download row's "other files" list (owner 2026-11-11: "by default you should only download the episode and thats
 * it / But if the release has other files than they should be visible in the downalods tab like in the torrent manager with
 * option to bring them in too"). The engine reports one row per file of the release that is not a video
 * (torrentSelection.js `otherFileRows`: { index, path, name, size, kind, state, withEpisode, broughtIn, downloaded }); this file
 * says how each reads and which one action it has. Pure: components/OtherFiles.svelte shows it.
 */

const KINDS = Object.freeze({ subtitle: 'Subtitles', font: 'Font', audio: 'Audio' })

export const OTHER_FILES_WORDS = Object.freeze({
  heading: 'Other files of this release',
  bring: 'Download this file too',
  leave: 'Stop downloading this file',
  notDownloaded: 'Not downloaded',
  downloaded: 'Downloaded',
  blocked: 'Blocked: Shiru never downloads this kind of file',
  // An archive (.zip, .rar, .7z) can be brought in, after one plain question (owner 2026-11-11: other files come "with option to
  // bring them in too"; the app cannot look inside an archive, so it says so first).
  archiveQuestion: "This is an archive. Shiru can't check what is inside it.",
  // Every other type outside pictures, plain text and media files is asked about the same way (security audit 2026-11-12).
  fileQuestion: "Shiru can't check what is inside this file.",
  archiveYes: 'Download it',
  archiveNo: "Don't download"
})

/** Whether bringing this file in is asked about first: the engine reports it as `state: 'ask'` (or with an `ask` field). @param {any} row */
export function asksFirst (row) {
  return row?.state === 'ask' || (!!row?.ask && row?.state !== 'blocked' && row?.state !== 'downloaded' && row?.state !== 'downloading')
}

/**
 * @param {{ index?: number, name?: string, path?: string, size?: number, kind?: string, state?: string, withEpisode?: boolean, broughtIn?: boolean, downloaded?: number }} row
 * @returns {{ name: string, kind: string, status: string, action: 'bring' | 'leave' | null, actionLabel: string, muted: boolean, ask: boolean, question?: string }}
 *   `kind`: what the file is, '' when the engine only knows "other"; `status`: where it stands; `action`: the one thing the viewer
 *   can do with it, null for none (a blocked file, a finished one, one that came with the episode); `ask`: bringing it in is asked
 *   about first, with `question` (the archive's words for an archive, the file's for any other type)
 */
export function otherFileWords (row) {
  const name = String(row?.name || row?.path || '').trim() || '–'
  const kind = KINDS[row?.kind] || ''
  const state = row?.state
  if (state === 'blocked') return { name, kind, status: OTHER_FILES_WORDS.blocked, action: null, actionLabel: '', muted: true, ask: false }
  if (state === 'downloaded') return { name, kind, status: OTHER_FILES_WORDS.downloaded, action: null, actionLabel: '', muted: false, ask: false }
  if (state === 'downloading') {
    const size = Number(row?.size) || 0
    const percent = size > 0 ? Math.max(0, Math.min(99, Math.floor((Number(row?.downloaded) || 0) / size * 100))) : 0
    // Only a file the viewer brought in can be left out again; one that came with the episode goes with it.
    const mine = row?.broughtIn === true
    return { name, kind, status: `${percent}%`, action: mine ? 'leave' : null, actionLabel: mine ? OTHER_FILES_WORDS.leave : '', muted: false, ask: false }
  }
  const ask = asksFirst(row)
  return { name, kind, status: OTHER_FILES_WORDS.notDownloaded, action: 'bring', actionLabel: OTHER_FILES_WORDS.bring, muted: true, ask,
    ...(ask ? { question: row?.ask === 'file' ? OTHER_FILES_WORDS.fileQuestion : OTHER_FILES_WORDS.archiveQuestion } : {}) }
}

/** "and 12 more files" for a release with more files than the list holds, '' for none. @param {unknown} more */
export function moreFilesLine (more) {
  const n = Number(more)
  return Number.isInteger(n) && n > 0 ? `and ${n} more file${n === 1 ? '' : 's'}` : ''
}
