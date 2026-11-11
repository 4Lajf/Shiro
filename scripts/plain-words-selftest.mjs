// Plain words (common/modules/plainWords.js): a failed request's line has no status number or status text, and every notice the
// download engine sends (read from client/core/webtorrent.js itself, so a new notice is checked too) reaches the viewer without a
// technical word. Owner rule: no technical terms in anything a viewer reads.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { plainStatusLine, joinLines, plainTorrentNotice, plainUsenetError, plainSyncplayError, plainFileError, plainErrorDescription, plainErrorNote } from '../common/modules/plainWords.js'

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
// A library's own error text never reaches the viewer as it is.
assert.deepEqual(plainTorrentNotice('error', 'Error: ECONNRESET at TCP.onStreamRead'), { title: 'Downloads', description: 'A download ran into a problem.' })
assert.deepEqual(plainTorrentNotice('warn', 'something odd'), { title: 'Downloads', description: 'A download ran into a problem.' })
assert.equal(plainTorrentNotice('info', 'Rescan complete: 2 missing torrents found, 5 removed from cache.').description, 'Check done: 2 missing, 5 removed from the list.')
// The Usenet hand-off's and Syncplay's own failure texts (electron/src/main/seasonal/sabnzbd.js, ipc.js; syncplay/client.js) in plain words.
for (const raw of ['SABnzbd HTTP 401', 'SABnzbd HTTP 503', 'NZBGet HTTP 500', 'SABnzbd rejected NZB', 'Download client URL not configured',
  'NZBGet handoff requires NZB content (fetch nzb first)', 'No NZB content', 'The NZB could not be fetched to select its files.',
  'The NZB no longer holds the files proven for this episode.', 'connect ECONNREFUSED 127.0.0.1:8080', '', undefined]) {
  const line = plainUsenetError(raw)
  assert.ok(line && !TECHNICAL.test(line) && !/nzb|sabnzbd|nzbget|url/i.test(line), `usenet "${raw}" -> "${line}"`)
}
for (const raw of ['Could not reach syncplay.pl:8997 — check firewall or try another server', 'Could not reach a:1 (ETIMEDOUT) — port may be blocked',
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
console.log(`plain-words selftest: ok (${notes} error notes checked)`)
