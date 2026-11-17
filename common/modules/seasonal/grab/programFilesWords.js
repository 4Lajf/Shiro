/**
 * What a release's row says when the release holds program files (5.21, R456): the server lists each row's files that Shiru never
 * downloads (`dangerousFiles`, its scan of the release's file list with torrentSafety.js), and the row says how many there are and
 * of which kinds. True in both cases the download engine meets: with other videos beside them those files are skipped, without
 * them the whole download is refused (webtorrent.js `enforceTorrentSafety`); either way they never reach the disk.
 * The words are this chat's, accepted on its own under R456 and listed in the Monday report for the owner to correct.
 * Pure.
 */

/**
 * @param {unknown} dangerousFiles the row's `dangerousFiles` (file names or paths), or null when the server did not scan it
 * @returns {{ line: string, files: string } | null} `line`: the row's words; `files`: the names, for its hover text
 */
export function programFilesNote (dangerousFiles) {
  if (!Array.isArray(dangerousFiles)) return null
  const names = dangerousFiles.filter((f) => typeof f === 'string' && f.trim())
  if (!names.length) return null
  const kinds = [...new Set(names.map((f) => {
    const leaf = f.split(/[\\/]/).pop() || ''
    const dot = leaf.lastIndexOf('.')
    return dot > 0 ? leaf.slice(dot).toLowerCase() : ''
  }).filter(Boolean))].sort()
  const n = names.length
  const what = `${n} program ${n === 1 ? 'file' : 'files'}${kinds.length ? ` (${kinds.slice(0, 3).join(', ')}${kinds.length > 3 ? ', …' : ''})` : ''}`
  const shown = names.slice(0, 10).map((f) => f.split(/[\\/]/).pop())
  return {
    line: `Has ${what}. Shiru never downloads ${n === 1 ? 'it' : 'them'}.`,
    files: shown.join('\n') + (n > shown.length ? `\n…and ${n - shown.length} more` : '')
  }
}
