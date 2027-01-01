// Plain words (common/modules/plainWords.js): a failed request's line has no status number or status text, and every notice the
// download engine sends (read from client/core/webtorrent.js itself, so a new notice is checked too) reaches the viewer without a
// technical word. Owner rule: no technical terms in anything a viewer reads.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { RANK_OUTAGE_MESSAGES } from '../common/modules/seasonal/grab/rankedModal.js'
import { formatDangerousFilesMessage, formatSkippedDangerousFilesMessage } from '../common/modules/torrentSafety.js'
import { plainStatusLine, joinLines, plainTorrentNotice, plainTorboxError, plainUsenetError, plainSyncplayError, plainFileError, plainErrorDescription, plainErrorNote, plainShownError, plainMigrationStatus, ownLines, WORDS } from '../common/modules/plainWords.js'

const TECHNICAL = /torrent|magnet|tracker|seeder|cache|reannounce|engine|webtorrent|\bport\b|\bhttp\b|\b\d{3}\b|too many requests|unavailable/i

for (const status of [429, 500, 502, 503, 504, 401, 403, 404, 400, undefined]) {
  const line = plainStatusLine({ status })
  assert.ok(!TECHNICAL.test(line), `status ${status}: "${line}"`)
}
assert.equal(plainStatusLine(null), '')
assert.equal(joinLines('Failed to load.', '', null, 'The site is busy right now.'), 'Failed to load.\nThe site is busy right now.')
// One note, said once (2026-11-11 screenshot: the same sentence twice and 'Failed making request to Anilist!').
assert.equal(plainErrorDescription('Failed making request to Anilist!\nTry again in a minute.', { status: 429 }), 'AniList is busy right now. Try again in a minute.')
assert.equal(plainErrorDescription('Failed making request to MyAnimeList!\nTry again in a minute.\n', { status: 503 }), 'MyAnimeList is not answering right now. Try again later.')
assert.equal(plainErrorDescription('Failed making request to Anilist!\nTry again in a minute.', {}), 'AniList did not answer. Try again in a minute.')
assert.equal(plainErrorDescription('Failed to fetch the anime schedule!', { status: 429 }), 'Failed to fetch the anime schedule!\nThe site is busy right now. Try again in a minute.')
for (const [d, st] of [['Failed making request to Anilist!\nTry again in a minute.', 429], ['Failed making request to Anilist!\nTry again in a minute.', 500], ['x', 404]]) {
  const note = plainErrorDescription(d, { status: st })
  const sentences = note.split(/(?<=\.)\s+/)
  assert.equal(new Set(sentences).size, sentences.length, `said twice: ${note}`)
  assert.ok(!/Failed making request|\b\d{3}\b/.test(note), note)
}

// Every literal the engine dispatches as a notice, with sample values for its template parts.
const src = readFileSync(new URL('../client/core/webtorrent.js', import.meta.url), 'utf8')
const notices = []
for (const m of src.matchAll(/this\.dispatch\('(info|warn|error)',\s*(['`])((?:\\.|(?!\2).)*)\2/g)) {
  notices.push({ type: m[1], text: m[3].replace(/\$\{[^}]*\}/g, '3') })
}
assert.ok(notices.length >= 8, `found ${notices.length} engine notices; the pattern no longer reads webtorrent.js`)
for (const { type, text } of notices) {
  const shown = plainTorrentNotice(type, text)
  assert.ok(!TECHNICAL.test(shown.title) && !TECHNICAL.test(shown.description), `${type} "${text}" -> "${shown.title}: ${shown.description}"`)
}
// What the engine words itself for the viewer is shown as written (2026-11-11: each of these had become "A download ran into a
// problem."). Read from the engine's own dispatchError calls and from torrentSafety.js, so a reworded one is still checked.
// (Whatever quotes a line is written in: one in double quotes was not read, and the viewer got the general line for it.)
const ownErrors = [...src.matchAll(/this\.dispatchError\((['`"])((?:\\.|(?!\1).)*)\1\)/g)].map((m) => m[2].replace(/\$\{[^}]*\}/g, 'X'))
assert.ok(ownErrors.length >= 4, `found ${ownErrors.length} of the engine's own error lines; the pattern no longer reads webtorrent.js`)
for (const text of ownErrors) {
  for (const type of ['error', 'warn', 'info']) assert.deepEqual(plainTorrentNotice(type, text), { title: 'Downloads', description: text }, text)
}
// The safety notices are worded in the server's file (torrentSafety.js): the viewer reads them in the app's words, names kept.
for (const [text, shown] of [
  [formatDangerousFilesMessage(['setup.exe']), 'Blocked an unsafe download: it contains setup.exe. Shiro never downloads programs or scripts.'],
  [formatDangerousFilesMessage([]), 'Blocked an unsafe download: it contains dangerous files.'],
  [formatSkippedDangerousFilesMessage(['run.bat']), 'Skipped unsafe files: run.bat. Shiro never downloads programs or scripts.']
]) {
  for (const type of ['error', 'warn', 'info']) assert.deepEqual(plainTorrentNotice(type, text), { title: 'Downloads', description: shown }, text)
}
for (const fact of ['Not enough free space for', 'It is paused, and goes on by itself once there is room.', 'could not be deleted', 'Nobody who has this file is online', "This download can't be resumed now: its folder can't be reached.", "This download can't be resumed now: another program is using its files."]) {
  assert.ok(ownErrors.some((t) => t.includes(fact)), `the engine no longer says "${fact}": update TORRENT_OWN in plainWords.js with its new words`)
}
// The release window's own messages reach the empty-state card as lists of their sentences, which the card shows as written
// (2026-11-11: "Episode 5 airs Sat Nov 14 2026." and the outage lines were shown as "Something went wrong. Try again in a minute.").
assert.deepEqual(ownLines('Episode 5 airs in 3d 5h 30m.'), ['Episode 5 airs in 3d 5h 30m.'])
for (const line of Object.values(RANK_OUTAGE_MESSAGES)) {
  const lines = ownLines(line)
  assert.equal(lines.join(' '), line, 'nothing of the message is lost')
  assert.ok(lines.length >= 1 && lines.every((l) => /[.!?]$/.test(l)), line)
  // What went wrong before: the same text as a plain string is taken for raw text and replaced.
  assert.notEqual(plainShownError(line), line)
}
assert.deepEqual(ownLines('Shiro could not connect to the search service. Check your internet connection and try again.'), ['Shiro could not connect to the search service.', 'Check your internet connection and try again.'])
// The owner's own words for the three outages (2026-11-11): "the search service", never "the release list".
assert.deepEqual([RANK_OUTAGE_MESSAGES.refused, RANK_OUTAGE_MESSAGES.busy, RANK_OUTAGE_MESSAGES.unreachable], ['Shiro cannot look for episodes right now because the search service is unavailable. Try again later.', "Shiro's search service is busy right now. Try again in a moment.", 'Shiro could not connect to the search service. Check your internet connection and try again.'])
// The fourth line is not an outage: the server is still making the list after every ask (2026-11-12).
assert.deepEqual(Object.keys(RANK_OUTAGE_MESSAGES), ['refused', 'busy', 'unreachable', 'looking'])
assert.equal(RANK_OUTAGE_MESSAGES.looking, 'Shiro is still looking for downloads of this episode. Try again in a moment.')
assert.deepEqual(ownLines(null), [])
// A library's own error text never reaches the viewer as it is.
assert.deepEqual(plainTorrentNotice('error', 'Error: ECONNRESET at TCP.onStreamRead'), { title: 'Downloads', description: 'A download ran into a problem. Open Downloads in the Library to see which one.' })
assert.deepEqual(plainTorrentNotice('warn', 'something odd'), { title: 'Downloads', description: 'A download ran into a problem. Open Downloads in the Library to see which one.' })
assert.equal(plainTorrentNotice('info', 'Rescan complete: 2 missing torrents found, 5 removed from cache.').description, 'Check done: 2 missing, 5 removed from the list.')
// What the engine says of its own doing is not "a download ran into a problem": what it says is what to do.
for (const text of ['This download has no video Shiro can play. Choose another one.',
  'Show - 01 was stopped: a file of the same name is already there, and no folder of its own could be made for it.',
  'Show - 01 was stopped: "Show - 01.mkv" would have been written over something that is not its own. Add it again to get its other files.',
  'Show - 01 was stopped: "Show - 01.ass" is already there and is not part of it. Move that file or give it another name, then start the download again.']) {
  assert.equal(plainTorrentNotice('error', text).description, text)
}
for (const text of ['Could not launch external player: spawn C:\\x\\mpv.exe ENOENT', 'Selected download folder is not authorized. Please re-pick it in Settings.', 'Refused download folder outside authorized library roots']) {
  assert.match(plainTorrentNotice('warn', text).description, /^(?!.*(?:ENOENT|spawn|authorized)).*in Settings\.$/, text)
}
// Settings, "Test key": what TorBox or the connection said, in plain words.
for (const [raw, shown] of [['HTTP 502', /not answering/], ['HTTP 403', /did not accept/], ['BAD_TOKEN', /did not accept/], ['Invalid API key', /did not accept/], ['HTTP 429', /busy/],
  ['Request timed out after 12000ms', /too long/], ['Timed out waiting for TorBox', /too long/], ['Failed to fetch', /could not be reached/], ['fetch failed', /could not be reached/], ['', /could not be reached/], [undefined, /could not be reached/]]) {
  const line = plainTorboxError(raw)
  assert.match(line, shown, String(raw))
  assert.ok(!TECHNICAL.test(line) && !/fetch|ms\b/i.test(line), line)
}
// The Usenet hand-off's and Syncplay's own failure texts (electron/src/main/seasonal/sabnzbd.js, ipc.js; syncplay/client.js) in plain words.
for (const raw of ['SABnzbd HTTP 401', 'SABnzbd HTTP 503', 'NZBGet HTTP 500', 'SABnzbd rejected NZB', 'Download client URL not configured',
  'NZBGet handoff requires NZB content (fetch nzb first)', 'No NZB content', 'The NZB could not be fetched to select its files.',
  'The NZB no longer holds the files proven for this episode.', 'connect ECONNREFUSED 127.0.0.1:8080', '', undefined]) {
  const line = plainUsenetError(raw)
  assert.ok(line && !TECHNICAL.test(line) && !/nzb|sabnzbd|nzbget|url/i.test(line), `usenet "${raw}" -> "${line}"`)
}
// What keeps the Usenet app from taking it, in the texts Electron and the app give: not running is not a wrong address, and neither is a refusal.
for (const [texts, shown] of [
  [['net::ERR_CONNECTION_REFUSED', 'net::ERR_ADDRESS_UNREACHABLE', 'net::ERR_CONNECTION_TIMED_OUT', 'timeout 15000ms', 'HTTP 503'], /not answering/],
  [['net::ERR_NAME_NOT_RESOLVED', 'net::ERR_SSL_PROTOCOL_ERROR', 'Invalid download client URL', 'SABnzbd HTTP 404', "Unexpected token '<', \"<html>\" is not valid JSON"], /not found at its address/],
  [['SABnzbd HTTP 403', 'API Key Incorrect'], /address and key/],
  [['Download client URL not configured'], /address is not set/],
  [['SABnzbd rejected NZB'], /did not accept/]
]) for (const raw of texts) {
  const line = plainUsenetError(raw)
  assert.match(line, shown, raw)
  assert.ok(!TECHNICAL.test(line), line)
}
// The app's own stop at a Usenet site's daily allowance is not the viewer's Usenet app refusing (half-built audit HB10).
for (const raw of ['amenzb daily NZB download limit reached; Shiro waits for 00:00 UTC', 'amenzb daily API request limit reached; Shiro waits for 00:00 UTC']) {
  assert.equal(plainUsenetError(raw), "Today's limit for that Usenet site is used up. Try again tomorrow, or choose another download.")
}
assert.notEqual(plainUsenetError('SABnzbd rejected NZB'), plainUsenetError('amenzb daily NZB download limit reached; Shiro waits for 00:00 UTC'))
for (const raw of ['Could not reach syncplay.pl:8997. Check firewall or try another server.', 'Could not reach a:1 (ETIMEDOUT). Port may be blocked.',
  'Syncplay handshake timed out (TLS/Hello)', 'Host is required', 'Room is required', 'Connection closed', 'read ECONNRESET']) {
  const line = plainSyncplayError(raw)
  assert.ok(line && !TECHNICAL.test(line) && !/tls|hello|handshake|econn|etimedout/i.test(line), `syncplay "${raw}" -> "${line}"`)
}
assert.equal(plainSyncplayError(''), '')
for (const raw of ['No playable files were detected in this torrent. Choose another release.', "Cannot read properties of undefined (reading 'name')", '']) {
  const line = plainFileError(raw)
  assert.ok(line && !TECHNICAL.test(line) && !/properties|undefined/i.test(line), `file "${raw}" -> "${line}"`)
}
// Every error title and line upstream's callers pass to printError, read from their files (so a new one is checked too): the note
// shown has no technical word and no address.
const callers = ['common/modules/extensions/manager.js', 'common/modules/anime/anime.js', 'common/modules/anime/animedubs.js', 'common/modules/anime/animeschedule.js', 'common/modules/episodes.js']
const NOTE_TECHNICAL = /manifest|validation|initiali[sz]|repositor|cached|caching|jikan|mappings|fetch|config|Unable to/i
let notes = 0
for (const file of callers) {
  const src = readFileSync(new URL('../' + file, import.meta.url), 'utf8')
  for (const m of src.matchAll(/printError\(\s*(['`])((?:\\.|(?!\1).)*)\1\s*,\s*(['`])((?:\\.|(?!\3).)*)\3/g)) {
    const title = m[2].replace(/\$\{[^}]*\}/g, 'Name')
    const description = m[4].replace(/\$\{url\}/g, 'https://example.org/x.json').replace(/\$\{[^}]*\}/g, 'Name')
    const note = plainErrorNote(title, description, { status: 503 })
    notes++
    assert.ok(!NOTE_TECHNICAL.test(note.title) && !NOTE_TECHNICAL.test(note.description) && !/https?:/.test(note.description), `${file}: "${title}" / "${description}" -> "${note.title}" / "${note.description}"`)
  }
}
assert.ok(notes >= 12, `read ${notes} printError calls; the pattern no longer reads the callers`)
assert.deepEqual(plainErrorNote('Unexpected error initializing extensions', 'TypeError: x is not a function', {}), { title: 'Extensions could not start', description: '' })
// 'Search Failed' on failures that are not searches gets a title from the caller's line.
assert.equal(plainErrorNote('Search Failed', 'Failed to fetch the anime schedule(s)!', { status: 503 }).title, 'Schedule not loaded')
assert.equal(plainErrorNote('Search Failed', 'Failed to fetch the TV anime mappings!', {}).title, 'Show details not loaded')
// AniList's and MyAnimeList's failed requests are not searches either (audit 2026-11-11, item 7).
assert.deepEqual(plainErrorNote('Search Failed', 'Failed making request to Anilist!\nTry again in a minute.', { status: 429 }), { title: 'Could not load from AniList', description: 'AniList is busy right now. Try again in a minute.' })
assert.equal(plainErrorNote('Search Failed', 'Failed making request to MyAnimeList!\nTry again in a minute.\n', { status: 500 }).title, 'Could not load from MyAnimeList')
// No printError call of the app is left titled 'Search Failed' after the wording table.
for (const file of ['providers/anilist/anilist.js', 'providers/myanimelist/myanimelist.js', 'anime/animeschedule.js', 'anime/anime.js']) {
  const text = readFileSync(new URL(`../common/modules/${file}`, import.meta.url), 'utf8')
  for (const m of text.matchAll(/printError\('Search Failed',\s*'((?:\\.|[^'\\])*)'/g)) {
    const line = m[1].replace(/\\n/g, '\n')
    assert.notEqual(plainErrorNote('Search Failed', line, {}).title, 'Search Failed', `${file}: "${line}" is still titled Search Failed`)
  }
}
// The download screens' words (item 7): one wording for sharing, none of the technical ones in it.
{
  // (The setting's name is the owner's own word, "Seeding limit", and the queue button's blocked text names it: the two exceptions.)
  for (const [key, word] of Object.entries(WORDS)) assert.ok(!(['seedingLimit', 'limitBlocksQueue'].includes(key) ? /reannounce|magnet|migrat|cache/i : /seed|reannounce|magnet|migrat|cache/i).test(word), word)
}
// The empty-state card's raw errors (ErrorLine.svelte): plain, never the raw words.
for (const raw of ['Source nyaa found no results. Network is offline.', 'Source x is currently unavailable', 'Too Many Requests.', 'HTTP 503',
  'Request timed out', "TypeError: Cannot read properties of undefined (reading 'map')", 'Failed to fetch']) {
  const line = plainShownError(raw)
  assert.ok(line && !TECHNICAL.test(line) && !/source x|nyaa|typeerror|properties|undefined/i.test(line), `shown "${raw}" -> "${line}"`)
}
assert.equal(plainShownError(''), '')
// The data-move screen: every status line cache.js sets (read from the file) and the screen's own fallback, in plain words.
const cacheSrc = readFileSync(new URL('../common/modules/cache.js', import.meta.url), 'utf8')
const statuses = [...cacheSrc.matchAll(/migrationStatus\.set\('([^']+)'\)/g)].map((m) => m[1])
assert.ok(statuses.length >= 4, `read ${statuses.length} status lines from cache.js`)
for (const st of [...statuses, 'Preparing your data for migration...']) {
  const line = plainMigrationStatus(st)
  assert.ok(!/migrat|legacy|cached|query|media library|storage|database/i.test(line), `status "${st}" -> "${line}"`)
}
// An extension is named by the address it came from: a key or sign-in in it is not shown on screen.
for (const address of ['https://index.example.org/k3Yq8Zt1WmP0/finder', 'https://index.example.org/k3Yq8Zt1WmP0aB7cD4eF6gH9jK2lM5nO_rS-uVxXyZ1/finder', 'https://ext.example/index.json?token=k3Yq8Zt1WmP0/finder', 'https://me:k3Yq8Zt1WmP0@ext.example/index.json/finder']) {
  const note = plainErrorNote(`Failed to load extension ${address}`, 'Validation has failed', new Error('x'))
  assert.equal(JSON.stringify(note).includes('k3Yq8Zt1WmP0'), false, note.title)
  assert.match(note.title, /^The extension https:.*could not be loaded$/)
}

console.log(`plain-words selftest: ok (${notes} error notes, ${statuses.length} data-move lines checked)`)
