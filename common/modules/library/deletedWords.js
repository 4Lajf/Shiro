/**
 * What the Library says after a delete (pure). A delete through the app also tells automatic downloads not to fetch the same
 * episode back (LibraryPage.svelte `declineDeletedEpisodes`); the message said only "Deleted", so that second effect happened in
 * silence (half-built audit HB10; owner 2026-11-11: nothing final in silence). It is said now, with the way back.
 */

/** The line about episodes that will not come back by themselves; '' when none was marked. @param {number} episodes how many episodes were marked */
export function notAgainLine (episodes) {
  const n = Number(episodes) || 0
  if (n <= 0) return ''
  return n === 1
    ? 'Shiro will not download this episode again by itself. Download it yourself if you want it back.'
    : 'Shiro will not download these episodes again by itself. Download them yourself if you want them back.'
}

/**
 * The description under "Deleted": what went, then what else it means.
 * @param {{ label?: string, files?: number, episodes?: number }} o `label`: what the delete was asked for ("episode 3");
 *   `files`: how many files went (said when there is no label); `episodes`: how many episodes were marked as not wanted
 * @returns {string | undefined}
 */
export function deletedDescription ({ label = '', files = 0, episodes = 0 } = {}) {
  const what = String(label || '').trim() || (files > 0 ? `${files} file${files === 1 ? '' : 's'}` : '')
  const more = notAgainLine(episodes)
  // A label that already ends its sentence ("Episode 3 removed.") gets no second full stop (open work 3.13).
  const sentence = what && more ? `${what.charAt(0).toUpperCase()}${what.slice(1)}${/[.!?]$/.test(what) ? '' : '.'}` : what
  const text = [sentence, more].filter(Boolean).join(' ')
  return text || undefined
}

/** Files left alone because Shiro only guessed what they are; '' when there are none. @param {number} files */
export function unsureLine (files) {
  const n = Number(files) || 0
  if (n <= 0) return ''
  return `${n === 1 ? '1 file stays' : `${n} files stay`}: Shiro is not sure yet which show ${n === 1 ? 'it belongs' : 'they belong'} to. Refresh the library, or pick the right show with "Wrong show…", then delete again.`
}

/**
 * Why some files were not deleted, and what to do about it.
 * @param {Array<{ code?: string }>} failed the files that stayed, each with why (electron/src/main/libraryFs.js `deleteFiles`)
 * @returns {string} '' when every file went
 */
export function notDeletedLine (failed = []) {
  const others = failed.filter((f) => f?.code !== 'not-connected')
  const count = `${others.length} file${others.length === 1 ? '' : 's'} could not be deleted.`
  return [
    others.length && (others.some((f) => f?.code === 'not-allowed')
      ? `${count} In Settings, select your download location and library folders again, then delete again.`
      : `${count} A file may be open in the player or another program. Close it, then delete again.`),
    others.length < failed.length && 'The drive these files are on is not connected. Connect it, then delete again.'
  ].filter(Boolean).join(' ')
}
