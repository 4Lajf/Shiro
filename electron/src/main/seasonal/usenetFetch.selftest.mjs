/**
 * Usenet download guards.
 *   node --import ./scripts/shiru-node-hooks.mjs electron/src/main/seasonal/usenetFetch.selftest.mjs
 *
 * The alias hook is required: this module pulls the shared torrent-safety guard through
 * `@/`, which is the whole point — the NZB path and the torrent path must refuse exactly
 * the same files, and they cannot drift if they share the implementation.
 */
import assert from 'node:assert/strict'
import { downloadNzb, fileNameFromSubject } from './usenetFetch.js'

/**
 * A minimal single-file NZB. Quotes are entity-escaped because an NZB writes the file name
 * inside an XML attribute — leaving them raw truncates the subject at the first one, which
 * silently produces an empty file name and makes every guard look like it passed.
 * @param {string} subject
 */
const nzb = (subject) => `<?xml version="1.0" encoding="iso-8859-1" ?>
<nzb xmlns="http://www.newzbin.com/DTD/2003/nzb">
<file poster="x@y.z" date="1700000000" subject="${subject.replace(/"/g, '&quot;')}">
<groups><group>alt.binaries.test</group></groups>
<segments><segment bytes="100" number="1">abc@news</segment></segments>
</file></nzb>`

assert.equal(fileNameFromSubject('[1/1] - "Show - 01.mkv" yEnc (1/1)'), 'Show - 01.mkv')

/**
 * Usenet is the path that needs the content guard most, and had none.
 *
 * The reason executables are rare on the trackers is that uploads get flagged and removed
 * within hours — a fact about community moderation, not about the files. Usenet has no
 * moderation, no uploader reputation and no reporting, articles persist for years, and the
 * candidate filter exempts NZB rows from the trusted-uploader requirement outright because
 * a Nyaa badge is not something Usenet has. So nothing upstream was checking these at all.
 *
 * `no_provider` is the pass signal: it means the payload cleared the content gate and got
 * as far as needing a configured server, which these cases deliberately do not supply.
 */
const cases = [
  ['executable', '[1/1] - "Show.S01E01.exe" yEnc (1/1)', 'unsafe_file'],
  ['script', '[1/1] - "installer.bat" yEnc (1/1)', 'unsafe_file'],
  ['double extension', '[1/1] - "Show - 01.mkv.exe" yEnc (1/1)', 'unsafe_file'],
  ['shortcut', '[1/1] - "watch.lnk" yEnc (1/1)', 'unsafe_file'],
  ['web page', '[1/1] - "read me.html" yEnc (1/1)', 'unsafe_file'],
  ['legit mkv', '[1/1] - "[Group] Show - 01 (1080p).mkv" yEnc (1/1)', 'no_provider'],
  ['legit mp4', '[1/1] - "Show.S01E01.1080p.mp4" yEnc (1/1)', 'no_provider'],
  ['archive', '[1/1] - "Show.S01E01.rar" yEnc (1/1)', 'needs_extraction']
]

for (const [name, subject, want] of cases) {
  const result = await downloadNzb({ nzb: nzb(subject), destDir: '.', server: {} })
  assert.equal(result.ok, false)
  assert.equal(result.reason, want, `${name}: expected ${want}, got ${result.reason}`)
}

// The gate runs before the provider check, so an unsafe payload is refused without ever
// opening a connection or fetching a byte.
const early = await downloadNzb({ nzb: nzb('[1/1] - "x.exe" yEnc (1/1)'), destDir: '.', server: { host: 'news.example' } })
assert.equal(early.reason, 'unsafe_file')
assert.match(early.detail, /x\.exe/)

console.log('usenetFetch: all checks passed')
