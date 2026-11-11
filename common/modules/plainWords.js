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
export function plainStatusLine (error, site = 'The site') {
  const status = Number(error?.status)
  if (status === 429) return `${site} is busy right now. Try again in a minute.`
  if (status >= 500) return `${site} is not answering right now. Try again later.`
  if (status === 401 || status === 403) return `${site} turned the request down. Signing in again may help.`
  if (status === 404) return `${site} does not have it.`
  return ''
}

/**
 * A failed request's whole note, said once (2026-11-11: AniList's busy note read "Failed making request to Anilist! / Try again in a
 * minute. / The site is busy right now. Try again in a minute."). Upstream callers pass 'Failed making request to <site>!' and
 * 'Try again in a minute.' (anilist.js, myanimelist.js): those two lines give way to one line naming the site; any other line of
 * the caller's stays.
 * @param {string | null | undefined} description the caller's lines
 * @param {{ status?: number } | null | undefined} error
 * @returns {string}
 */
export function plainErrorDescription (description, error) {
  const lines = String(description || '').split('\n').map((l) => l.trim()).filter(Boolean)
  const named = lines.map((l) => l.match(/^Failed making request to ([A-Za-z]+)/i)?.[1]).find(Boolean)
  const site = named ? (/myanimelist/i.test(named) ? 'MyAnimeList' : /anilist/i.test(named) ? 'AniList' : named) : null
  const kept = lines.filter((l) => !/^Failed making request to /i.test(l) && !/^Try again in a minute\.?$/i.test(l))
  const status = plainStatusLine(error, site || 'The site')
  return joinLines(...kept, status || (site ? `${site} did not answer. Try again in a minute.` : ''))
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

/**
 * Why a hand-off to the viewer's Usenet app failed, in plain words (the main process's texts name HTTP codes, NZB, URLs:
 * electron/src/main/seasonal/sabnzbd.js, ipc.js). The raw text stays in the debug log.
 * @param {string | null | undefined} raw
 * @returns {string}
 */
export function plainUsenetError (raw) {
  const text = String(raw || '')
  if (/URL not configured|address/i.test(text)) return "Your Usenet app's address is not set. Add it in Settings."
  if (/HTTP (401|403)|api ?key|unauthori/i.test(text)) return 'Your Usenet app turned it down. Check its address and key in Settings.'
  if (/HTTP \d{3}|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|fetch failed/i.test(text)) return 'Your Usenet app is not answering. Check that it is running.'
  if (/no longer holds the files/i.test(text)) return "This Usenet copy no longer has the episode's files. Pick another release."
  if (/could not be fetched|No NZB content|requires NZB content/i.test(text)) return 'The Usenet file could not be downloaded. Try again in a minute.'
  if (/rejected/i.test(text)) return 'Your Usenet app did not accept it.'
  return 'Your Usenet app did not take it.'
}

/**
 * A Syncplay connection problem in plain words (electron/src/main/syncplay/client.js texts carry error codes and protocol names).
 * @param {string | null | undefined} raw
 * @returns {string}
 */
export function plainSyncplayError (raw) {
  const text = String(raw || '')
  if (/Host is required/i.test(text)) return 'Enter the server address.'
  if (/Room is required/i.test(text)) return 'Enter a room name.'
  if (/Connection closed/i.test(text)) return 'The server closed the connection.'
  if (/reach|blocked|ETIMEDOUT|ENETUNREACH|timed out|handshake/i.test(text)) return 'Could not connect to that server. Check the address, or try another server or network.'
  return text ? 'Could not connect to that server.' : ''
}

/**
 * Why the player could not open a download's files (MediaHandler.svelte handleFiles), in plain words; anything else it throws is
 * the code's own text, which goes to the debug log.
 * @param {string | null | undefined} raw
 * @returns {string}
 */
export function plainFileError (raw) {
  if (/No playable files/i.test(String(raw || ''))) return 'This download has no video Shiru can play. Pick another release.'
  return 'Shiru could not open this download. Try again, or pick another release.'
}
