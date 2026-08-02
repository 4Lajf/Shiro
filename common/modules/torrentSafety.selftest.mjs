/**
 * Quick checks for torrent safety helpers.
 *   node common/modules/torrentSafety.selftest.mjs
 */
import assert from 'node:assert/strict'
import {
  isDangerousTorrentFileName,
  findDangerousTorrentFiles,
  formatDangerousFilesMessage
} from './torrentSafety.js'

assert.equal(isDangerousTorrentFileName('[SubsPlease] Show - 01.mkv'), false)
assert.equal(isDangerousTorrentFileName('Show.srt'), false)
assert.equal(isDangerousTorrentFileName('Show.iso'), false)
assert.equal(isDangerousTorrentFileName('malware.exe'), true)
assert.equal(isDangerousTorrentFileName('folder/setup.MSI'), true)
assert.equal(isDangerousTorrentFileName('clip.mkv.exe'), true)
assert.equal(isDangerousTorrentFileName('payload.exe.mkv'), true)
assert.equal(isDangerousTorrentFileName('run.bat'), true)
assert.equal(isDangerousTorrentFileName('hook.js'), true)
assert.equal(isDangerousTorrentFileName('readme.html'), true)
assert.equal(isDangerousTorrentFileName('disk.img'), true)
assert.equal(isDangerousTorrentFileName('help.chm'), true)
assert.equal(isDangerousTorrentFileName('codec.ax'), true)
assert.equal(isDangerousTorrentFileName('pkg.deb'), true)

const hits = findDangerousTorrentFiles([
  { name: 'Show/01.mkv' },
  { name: 'Show/crack.exe' },
  { name: 'Show/readme.txt' }
])
assert.deepEqual(hits, ['crack.exe'])

const msg = formatDangerousFilesMessage(['a.exe', 'b.bat', 'c.ps1', 'd.scr', 'e.dll'])
assert.match(msg, /a\.exe/)
assert.match(msg, /\+1 more/)

// Evasion attempts. The guard reads the stored name, not the rendered one, so a
// right-to-left override that displays "Showexe.mkv" cannot hide a real .exe.
assert.equal(isDangerousTorrentFileName('Show‮vkm.exe'), true, 'RTL-override spoof')
assert.equal(isDangerousTorrentFileName('SETUP.EXE'), true, 'case')
assert.equal(isDangerousTorrentFileName('evil.exe.'), true, 'trailing dot')
assert.equal(isDangerousTorrentFileName('evil.exe '), true, 'trailing space')
assert.equal(isDangerousTorrentFileName('Show\\subs\\evil.ps1'), true, 'windows path')
assert.equal(isDangerousTorrentFileName('Watch me.lnk'), true, 'shortcut')

// Deliberately allowed. `.iso` is excluded because Blu-ray remuxes use it, and archives
// are allowed because Shiru never extracts them — neither is executed by the app.
assert.equal(isDangerousTorrentFileName('Show BD.iso'), false, 'iso stays allowed for remuxes')
assert.equal(isDangerousTorrentFileName('Show extras.rar'), false, 'archives are not executed')
assert.equal(isDangerousTorrentFileName('evil'), false, 'no extension is not executable')

console.log('torrentSafety: all checks passed')
