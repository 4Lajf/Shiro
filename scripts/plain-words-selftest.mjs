// Plain words (common/modules/plainWords.js): a failed request's line has no status number or status text, and every notice the
// download engine sends (read from client/core/webtorrent.js itself, so a new notice is checked too) reaches the viewer without a
// technical word. Owner rule: no technical terms in anything a viewer reads.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { plainStatusLine, joinLines, plainTorrentNotice } from '../common/modules/plainWords.js'

const TECHNICAL = /torrent|magnet|tracker|seeder|cache|reannounce|engine|webtorrent|\bport\b|\bhttp\b|\b\d{3}\b|too many requests|unavailable/i

for (const status of [429, 500, 502, 503, 504, 401, 403, 404, 400, undefined]) {
  const line = plainStatusLine({ status })
  assert.ok(!TECHNICAL.test(line), `status ${status}: "${line}"`)
}
assert.equal(plainStatusLine(null), '')
assert.equal(joinLines('Failed to load.', '', null, 'The site is busy right now.'), 'Failed to load.\nThe site is busy right now.')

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
console.log(`plain-words selftest: ok (${notices.length} engine notices checked)`)
