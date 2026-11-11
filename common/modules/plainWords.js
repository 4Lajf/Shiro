/**
 * Plain words for messages the viewer sees (owner rule: no technical terms in anything a viewer reads; plain-words sweep
 * 2026-11-11, inventory .local/shiru-ui/shiru-ui-plain-words-inventory-2026-11-11.md in the main checkout). Upstream's files call
 * these through one-line seams, so their own code stays as upstream wrote it; the raw text still goes to the debug log there.
 */

/**
 * One plain line for a failed request, from its HTTP status (no number, no status text). Empty when there is nothing useful to add.
 * @param {{ status?: number } | null | undefined} error
 * @returns {string}
 */
export function plainStatusLine (error) {
  const status = Number(error?.status)
  if (status === 429) return 'The site is busy right now. Try again in a minute.'
  if (status >= 500) return 'The site is not answering right now. Try again later.'
  if (status === 401 || status === 403) return 'The site turned the request down. Signing in again may help.'
  if (status === 404) return 'The site does not have it.'
  return ''
}

/** Description lines joined, empty ones left out. @param {...(string | null | undefined)} lines */
export const joinLines = (...lines) => lines.filter((l) => typeof l === 'string' && l.trim()).join('\n')

/** The download engine's own notices, in plain words. Each: [pattern, words or (match) => words]. */
const TORRENT_NOTICES = /** @type {Array<[RegExp, string | ((m: RegExpMatchArray) => string)]>} */ ([
  [/^Torrent queued for background download/i, 'Added to your downloads. You can follow it in the Library.'],
  [/^Detected already downloaded files/i, 'Found files you already have. Checking them; this can take a minute.'],
  [/^Rescanning the torrent cache/i, 'Checking your downloads again. This takes a moment.'],
  [/^Rescan complete: (\d+) missing torrents found, (\d+) removed/i, (m) => `Check done: ${m[1]} missing, ${m[2]} removed from the list.`],
  [/^A Magnet Link has been detected/i, 'Adding the download. Its files will show shortly.'],
  [/^Reannounce successful for (.+)$/i, (m) => `Looking again for people sharing ${m[1]}.`],
  [/^Tracker \S+ is not answering, so its seeder counts are unknown for the next (\d+) minutes/i, (m) => `Some sharing counts are missing for the next ${m[1]} minutes.`],
  [/^Failed to update seeder counts/i, 'Could not count who is sharing right now.'],
  [/^Availability Warning!/i, 'Few people are sharing this release, so it may stop to load while playing.'],
  [/^This torrent is already queued and downloading in the background/i, 'This one is already downloading.']
])

/**
 * A download engine notice as the viewer sees it: a plain title and line. A known notice is reworded; an unknown warning or error
 * (a library's own text) becomes one fixed line, since its words are not the viewer's; an unknown information line is kept.
 * @param {string} type 'info' | 'warn' | 'error' | other
 * @param {string} message the engine's text
 * @returns {{ title: string, description: string }}
 */
export function plainTorrentNotice (type, message) {
  const text = String(message ?? '')
  for (const [pattern, words] of TORRENT_NOTICES) {
    const m = text.match(pattern)
    if (m) return { title: 'Downloads', description: typeof words === 'function' ? words(m) : words }
  }
  if (type === 'warn' || type === 'error') return { title: 'Downloads', description: 'A download ran into a problem.' }
  return { title: 'Downloads', description: text }
}
