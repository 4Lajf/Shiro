/**
 * Plain words for messages the viewer sees (owner rule: no technical terms in anything a viewer reads; plain-words sweep
 * 2026-11-11, inventory .local/shiro-ui/shiro-ui-plain-words-inventory-2026-11-11.md in the main checkout). Upstream's files call
 * these through one-line seams, so their own code stays as upstream wrote it; the raw text still goes to the debug log there.
 */

import { LIST_NOT_LOADED } from './providers/userListAnswer.js'
import { shownExtension } from './settingsSecrets.js'
import { plainRelayError } from './relayServerConfig.js'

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
  const kept = lines.filter((l) => !/^Failed making request to /i.test(l) && !/^Try again in a minute\.?$/i.test(l)).map(plainErrorLine)
  const status = plainStatusLine(error, site || 'The site')
  return joinLines(...kept, status || (site ? `${site} did not answer. Try again in a minute.` : ''))
}

/**
 * Upstream callers' error titles and lines (extensions/manager.js, anime.js, animedubs.js, animeschedule.js, episodes.js), in plain
 * words. Applied where the note is shown (networking.js printError), so upstream's text stays as upstream wrote it (coordinator
 * 2026-11-11: our code in our own files, smallest seams). Each: [pattern, words or (match) => words]; a line not listed stays.
 */
const ERROR_TITLES = /** @type {Array<[RegExp, string | ((m: RegExpMatchArray) => string)]>} */ ([
  [/^Failed to fetch Source$/i, 'This source could not be loaded'],
  [/^Failed to load source$/i, 'This source could not be loaded'],
  [/^Failed to load extension (.+)$/i, (m) => `The extension ${shownExtension(m[1], true)} could not be loaded`], // named by its address, which can hold a key,
  [/^Failed to fetch Extension$/i, 'An extension could not be downloaded'],
  [/^Failed to Update Extensions$/i, 'Extensions could not be updated'],
  [/^Invalid extension format$/i, 'This is not a valid extension'],
  [/^Unexpected error initializing extensions$/i, 'Extensions could not start'],
  [/^Failed to update Source Repository$/i, 'This source could not be updated'],
  [/^Extension update check failed$/i, 'Extension updates could not be checked'],
  [/^Dub Caching Failed$/i, 'Dub list not loaded'],
  [/^Episode Fetching Failed$/i, 'Episode list not loaded']
])
const ERROR_LINES = /** @type {Array<[RegExp, string]>} */ ([
  [/^Unable to load manifest for: /i, 'Check the address and try again.'],
  [/^An unexpected error occurred loading: /i, 'Check the address and try again.'],
  [/^Unable to update repository for: /i, 'Check the address and try again.'],
  [/^Unable to fetch extension code$/i, 'Its file could not be downloaded. Try again later.'],
  [/^Unable to load extension for: /i, 'Its file could not be downloaded. Try again later.'],
  [/^Validation has failed$/i, 'It is not a valid extension, so it was skipped.'],
  [/^Initialization has failed$/i, 'It could not start.'],
  [/^Unable to check for updates or update extensions\.?$/i, 'Try again later.'],
  [/^The previously cached version will be used if available$/i, 'The extensions you have keep working.'],
  [/^Failed to fetch the .* anime mappings!?$/i, 'Show details could not be loaded.'],
  [/^Failed to load dub information!?$/i, 'The dub list could not be loaded.'],
  [/^Failed to fetch the anime schedule\(s\)!?$/i, 'The schedule could not be loaded.'],
  [/^Failed to fetch (?:jikan|tenrai) anime episodes!?$/i, 'The episode list could not be loaded.']
])
/** 'Search Failed' notes that are not searches, by the caller's line (anime.js, animeschedule.js, anilist.js, myanimelist.js). */
const SEARCH_FAILED_BY_LINE = /** @type {Array<[RegExp, string]>} */ ([
  [/anime mappings/i, 'Show details not loaded'],
  [/anime schedule/i, 'Schedule not loaded'],
  [/home feed/i, 'New episodes not loaded'],
  [/making request to Anilist/i, 'Could not load from AniList'],
  [/making request to MyAnimeList/i, 'Could not load from MyAnimeList']
])

/**
 * Words for things the download screens name (audit 2026-11-11, item 7: "Stop Seeding", "Reannounce", "paste a magnet link" and
 * "Unseeded" stood beside "Stop sharing some"). One place, so the screens say the same thing the same way.
 */
export const WORDS = Object.freeze({
  startSharing: 'Start Sharing',
  stopSharing: 'Stop Sharing',
  lookAgain: 'Look again for people who have it',
  pauseSharing: 'Pause Sharing',
  // A finished download that is being shared: its row's status, and the count above the rows ("2 sharing").
  sharing: 'Sharing',
  sharingCount: 'sharing',
  // The setting keeps the owner's own word for it (2026-11-10 "no seeding limit by default", 2026-11-11 "seeding limit to 10").
  seedingLimit: 'Seeding limit',
  nobodySharing: 'Nobody online',
  filterOrPaste: 'Filter, or paste a download link',
  scheduleNotLoaded: 'Schedule not loaded',
  dataMoveTitle: 'Moving your data',
  dataMoveLine: 'Shiro is tidying up what it saved on this device. This only happens once.'
})
/** Titles whose description is the code's own error text (manager.js passes error.message): the description is not shown. */
const RAW_DESCRIPTION_TITLES = /^Unexpected error initializing extensions$/i

/** @param {string} line */
function plainErrorLine (line) {
  for (const [pattern, words] of ERROR_LINES) if (pattern.test(line)) return words
  return line
}

/** An error note's title in plain words. @param {string | null | undefined} title */
export function plainErrorTitle (title, description = '') {
  const text = String(title ?? '')
  // Upstream's callers title every failed request 'Search Failed', searches or not: the caller's own line says what it was.
  if (/^Search Failed$/i.test(text)) {
    for (const [pattern, words] of SEARCH_FAILED_BY_LINE) if (pattern.test(String(description ?? ''))) return words
  }
  for (const [pattern, words] of ERROR_TITLES) {
    const m = text.match(pattern)
    if (m) return typeof words === 'function' ? words(m) : words
  }
  return text
}

/**
 * The whole note printError shows: title and description in plain words, each said once.
 * @param {string} title @param {string | null | undefined} description @param {{ status?: number } | null | undefined} error
 * @returns {{ title: string, description: string }}
 */
export function plainErrorNote (title, description, error) {
  return { title: plainErrorTitle(title, description), description: plainErrorDescription(RAW_DESCRIPTION_TITLES.test(String(title ?? '')) ? '' : description, error) }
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
  [/^Tracker \S+ is not answering, so its seeder counts are unknown for the next (\d+) minutes/i, (m) => `For the next ${m[1]} minutes Shiro cannot count how many people are sharing some downloads.`],
  [/^Failed to update seeder counts/i, 'Could not count who is sharing right now.'],
  [/^Availability Warning!/i, 'Few people are sharing this one, so it may pause to load while you watch.'],
  [/^This torrent is already queued and downloading in the background/i, 'This one is already downloading.'],
  // The safety notices are worded in torrentSafety.js, the server's file: said plainly here until its words change there.
  [/^Blocked unsafe torrent \(dangerous files detected\)/i, 'Blocked an unsafe download: it contains dangerous files.'],
  [/^Blocked unsafe torrent: contains (.+)\. Shiro never downloads executables or scripts\.$/i, (m) => `Blocked an unsafe download: it contains ${m[1]}. Shiro never downloads programs or scripts.`],
  [/^Skipped unsafe files: (.+)\. Shiro never downloads executables or scripts\.$/i, (m) => `Skipped unsafe files: ${m[1]}. Shiro never downloads programs or scripts.`],
  [/^Could not launch external player/i, 'Your external player could not be opened. Choose it again in Settings.'],
  [/^(?:Selected download folder is not authorized|Refused download folder outside)/i, 'Shiro is not allowed to save to the chosen download folder. Choose it again in Settings.'],
  [/^Download server:\s*(.*) Shiro tries again by itself\.$/i, (m) => `Download server: ${plainRelayError(m[1])} Shiro tries again by itself.`],
  [/^Download server:\s*(.*)$/i, (m) => `Download server: ${plainRelayError(m[1])}`]
])

/**
 * Warnings and errors the engine words itself for the viewer (client/core/webtorrent.js: no free space, files that could not be
 * deleted, no one to download from; common/modules/torrentSafety.js: an unsafe release). They say what happened and what to do, so
 * they are shown as written (2026-11-11: each had become the fixed "A download ran into a problem." line).
 */
const TORRENT_OWN = [/^Not enough free space for /, /^Some files of .+ could not be deleted/, /^Blocked an unsafe download/, /^Skipped unsafe files/, /^Nobody who has this file is online/, /^This download can't be resumed now/, /^This download has no video Shiro can play/, /^Shiro could not tell which video of this release you asked for/, / was stopped: (?:a file of the same name is already there|".*" would have been written over|".*" is already there and is not part of it)/]

/**
 * A download engine notice as the viewer sees it: a plain title and line. A known notice is reworded; one the engine words itself
 * for the viewer (`TORRENT_OWN`) is kept as written; any other warning or error (a library's own text) becomes one fixed line,
 * since its words are not the viewer's; an unknown information line is kept.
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
  if (TORRENT_OWN.some((pattern) => pattern.test(text))) return { title: 'Downloads', description: text }
  if (type === 'warn' || type === 'error') return { title: 'Downloads', description: 'A download ran into a problem. Open Downloads in the Library to see which one.' }
  return { title: 'Downloads', description: text }
}

/**
 * Why the check of a TorBox key failed, in plain words (client/lib/torbox.js passes on TorBox's own text, a status or a connection error).
 * @param {unknown} error
 */
export function plainTorboxError (error) {
  const text = String((error instanceof Error ? error.message : error) ?? '')
  if (/\b40[13]\b|bad.?token|(?:invalid|wrong|no).{0,20}(?:key|token)|unauthori[sz]ed|not authenticated/i.test(text)) return 'TorBox did not accept this key. Check that all of it was copied.'
  if (/\b429\b|too many|rate.?limit/i.test(text)) return 'TorBox is busy right now. Try again in a minute.'
  if (/timed?.?out/i.test(text)) return 'TorBox took too long to answer. Try again in a moment.'
  if (/\b5\d\d\b/.test(text)) return 'TorBox is not answering right now. Try again later.'
  return 'TorBox could not be reached. Check your connection and try again.'
}

/**
 * What kept the viewer's Usenet app from taking a download: its `address` leads nowhere or to something else, or it is `silent` (not
 * running, not reached). null when it did answer, or the text says something else. The main process asks through Electron, whose errors
 * read "net::ERR_CONNECTION_REFUSED".
 * @param {string | null | undefined} raw
 * @returns {'address' | 'silent' | null}
 */
export function usenetAppTrouble (raw) {
  const text = String(raw || '')
  if (/client URL|ERR_(?:NAME_NOT_RESOLVED|INVALID_URL|UNSAFE_PORT|SSL|CERT|INVALID_HTTP_RESPONSE)|ENOTFOUND|HTTP 404|not valid JSON|Unexpected (?:token|end)/i.test(text)) return 'address'
  if (/HTTP 5\d\d|net::ERR_|ECONN|ETIMEDOUT|EHOSTUNREACH|timeout|timed out|socket hang up|fetch failed/i.test(text)) return 'silent'
  return null
}

/**
 * Why a hand-off to the viewer's Usenet app failed, in plain words (the main process's texts name HTTP codes, NZB, URLs:
 * electron/src/main/seasonal/sabnzbd.js, ipc.js). The raw text stays in the debug log.
 * @param {string | null | undefined} raw
 * @returns {string}
 */
export function plainUsenetError (raw) {
  const text = String(raw || '')
  // The app's own stop: a Usenet site allows so many downloads a day, and the app does not go past it (newznab.js `dailyLimit`).
  // Until 2026-11-12 this read "Your Usenet app did not take it.", which blamed the wrong thing (half-built audit HB10).
  if (USENET_DAY_LIMIT.test(text)) return USENET_DAY_LIMIT_WORDS
  if (/URL not configured/i.test(text)) return "Your Usenet app's address is not set. Add it in Settings."
  if (/HTTP (401|403)|api ?key|unauthori/i.test(text)) return 'Your Usenet app turned it down. Check its address and key in Settings.'
  const trouble = usenetAppTrouble(text)
  if (trouble === 'address') return "Your Usenet app was not found at its address. Check the address in Settings."
  if (trouble === 'silent') return 'Your Usenet app is not answering. Check that it is running, and its address in Settings.'
  if (/no longer holds the files/i.test(text)) return "This Usenet download no longer has the episode's files. Choose another one."
  if (/could not be fetched|No NZB content|requires NZB content/i.test(text)) return 'The Usenet file could not be downloaded. Try again in a minute.'
  if (/rejected/i.test(text)) return 'Your Usenet app did not accept it.'
  return 'Your Usenet app did not take it.'
}

/** The app's own text for the day's limit of a Usenet site (electron/src/main/seasonal/newznab.js `dailyLimit`). */
export const USENET_DAY_LIMIT = /daily (NZB download|API request) limit reached/i
export const USENET_DAY_LIMIT_WORDS = "Today's limit for that Usenet site is used up. Try again tomorrow, or choose another download."

/**
 * A Syncplay connection problem in plain words (electron/src/main/syncplay/client.js texts carry error codes and protocol names).
 * @param {string | null | undefined} raw
 * @returns {string}
 */
export function plainSyncplayError (raw) {
  const text = String(raw || '')
  if (/Host is required/i.test(text)) return 'Enter the server address.'
  if (/Room is required/i.test(text)) return 'Enter a room name.'
  if (/desktop-only/i.test(text)) return 'Syncplay is only available in the desktop app.'
  if (/password|incorrect|wrong password/i.test(text)) return 'The room or server password is incorrect.'
  if (/username|already in use|taken/i.test(text)) return 'That nickname is already in use on this server.'
  if (/TLS|certificate|CERT_/i.test(text)) return 'Could not establish a secure connection to that server.'
  if (/Connection refused|ECONNREFUSED/i.test(text)) return 'That server refused the connection.'
  if (/not found|ENOTFOUND/i.test(text)) return 'Could not find that server address.'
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
  if (/No playable files/i.test(String(raw || ''))) return 'This download has no video Shiro can play. Choose another one.'
  return 'Shiro could not open this download. Try again, or choose another one.'
}

/**
 * A message the app itself wrote, for the empty-state card (ErrorCard.svelte, upstream's): its sentences as a list, which the card
 * shows as written, the first one large and the rest under it, with no "Something went wrong." above. A plain string there is taken
 * for a library's or a source's raw text and gets `plainShownError` (2026-11-11: "Episode 5 airs Sat Nov 14 2026." and "Shiro
 * couldn't reach the release list..." were shown as "Something went wrong. Try again in a minute.").
 * @param {string | null | undefined} text
 * @returns {string[]}
 */
export function ownLines (text) {
  return String(text ?? '').split(/(?<=[.!?…])\s+(?=[A-Z])/).map((s) => s.trim()).filter(Boolean)
}

/**
 * The app's own lines that reach the card as a thrown error's text (Home's list rows read the viewer's list): shown, never
 * replaced by a general line. Seen in the app 2026-11-11: with AniList answering the list request with nothing, the row read "This
 * took too long. Try again." for the app's own "Failed to load your AniList anime lists. The request timed out or returned no
 * data..." (anilist.js getUserLists); "Not signed in to AniList. Open Profiles and log in again." would have read "Something went
 * wrong."
 */
const OWN_LIST_NOT_LOADED = /^Failed to load your (AniList |MyAnimeList )?anime lists?\b/
// (and what an AniList request hands on when AniList sent nothing that can be read: notFinal.js aniListNoAnswer)
const OWN_SHOWN_AS_WRITTEN = [/^Not signed in to (AniList|MyAnimeList)\. /, /^Your (AniList|MyAnimeList) sign-in has expired\. /, /^AniList did not answer\. /]

/**
 * Whether a text the card is about to show is the app's own line (about the viewer's list or sign-in). Such a line is the whole
 * message: no "Details" fold under it (seen 2026-11-11: the fold held the app's own longer wording of the same thing).
 * @param {string | null | undefined} raw
 */
export function isOwnShownLine (raw) {
  const text = String(raw ?? '').trim()
  return text === LIST_NOT_LOADED || OWN_LIST_NOT_LOADED.test(text) || OWN_SHOWN_AS_WRITTEN.some((pattern) => pattern.test(text))
}

/**
 * An error the empty-state card shows (ErrorCard.svelte via ErrorLine.svelte): the code's or a source's own text, in plain words.
 * The raw text stays behind a "Details" fold there. The app's own messages never come here: they are handed over as `ownLines`.
 * @param {string | null | undefined} raw
 * @returns {string}
 */
export function plainShownError (raw) {
  const text = String(raw ?? '').trim()
  if (!text) return ''
  // The list could not be loaded, however the app worded it: one line, saying what to do.
  if (text === LIST_NOT_LOADED || OWN_LIST_NOT_LOADED.test(text)) return LIST_NOT_LOADED
  if (OWN_SHOWN_AS_WRITTEN.some((pattern) => pattern.test(text))) return text
  if (/offline/i.test(text)) return 'You seem to be offline. Check your connection.'
  if (/too many requests|\b429\b|rate.?limit/i.test(text)) return 'The site is busy right now. Try again in a minute.'
  if (/timed? ?out|timeout/i.test(text)) return 'This took too long. Try again.'
  if (/unavailable|not answering|\b50[0-9]\b|failed to fetch|network/i.test(text)) return 'This source is not answering right now. Try again later.'
  return 'Something went wrong. Try again in a minute.'
}

/** The data-move screen's status lines (cache.js, upstream's), in plain words (Migration.svelte shows them). */
const MIGRATION_LINES = /** @type {Array<[RegExp, string]>} */ ([
  [/^Preparing your data for migration/i, 'Getting ready...'],
  [/^Migration complete/i, 'Done. Opening Shiro...'],
  [/^Moving media library to shared storage/i, 'Moving your saved show details...'],
  [/^Cleaning up legacy settings/i, 'Tidying up old settings...'],
  [/^Reorganizing your search and query history/i, 'Tidying up your search history...'],
  [/^Writing to shared database/i, 'Saving...'],
  [/^Migrating extension sources/i, 'Moving your extension sources...']
])
/** @param {string | null | undefined} status */
export function plainMigrationStatus (status) {
  const text = String(status ?? '')
  for (const [pattern, words] of MIGRATION_LINES) if (pattern.test(text)) return words
  return text
}
