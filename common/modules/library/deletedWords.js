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
    ? 'Shiru will not download this episode again by itself. Download it yourself if you want it back.'
    : 'Shiru will not download these episodes again by itself. Download them yourself if you want them back.'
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
