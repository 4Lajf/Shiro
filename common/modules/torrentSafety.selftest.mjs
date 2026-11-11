/**
 * Quick checks for torrent safety helpers.
 *   node common/modules/torrentSafety.selftest.mjs
 */
import assert from 'node:assert/strict'
import {
  isDangerousTorrentFileName,
  findDangerousTorrentFiles,
  dangerousTorrentFileIndexes,
  writtenFileName,
  writtenPathHasColon,
  formatDangerousFilesMessage
} from './torrentSafety.js'

assert.equal(isDangerousTorrentFileName('[SubsPlease] Show - 01.mkv'), false)
assert.equal(isDangerousTorrentFileName('Show.srt'), false)
assert.equal(isDangerousTorrentFileName('Show.iso'), false)
assert.equal(isDangerousTorrentFileName('malware.exe'), true)
assert.equal(isDangerousTorrentFileName('folder/setup.MSI'), true)
assert.equal(isDangerousTorrentFileName('clip.mkv.exe'), true)
// An executable extension inside the name is not executable: the OS opens the final type.
// Real archive names that the old embedded-extension rule wrongly blocked:
assert.equal(isDangerousTorrentFileName('payload.exe.mkv'), false)
assert.equal(isDangerousTorrentFileName('Somehow.I.was.Targeted.by.a.CPL.Kunoichi.1080p.HIDIVE.WEB-DL.AAC2.0.H.264-VARYG.mkv'), false)
assert.equal(isDangerousTorrentFileName('Samurai.Legend.S01E06.The.Unexpected.Mr..Bat.1080p.AMZN.WEB-DL.mkv'), false)
assert.equal(isDangerousTorrentFileName('one_piece_518_animeout.com.mkv'), false)
// Disguised executables found in the archive end in the dangerous extension and stay blocked.
for (const name of ['Re Zero - 45 (1080p) [0BD72208].mkv.scr', 'Show - 03 [360p].mkv.exe', 'Show - 12 [720p].mkv.lnk',
  'Show - 11 [720p].mkv.vbs', 'Show - 298 [480p].mkv                          .exe', 'Wing01Patch.bat']) {
  assert.equal(isDangerousTorrentFileName(name), true, name)
}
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

// A name is judged as it will be written to disk (security audit 2026-11-11, row 3). The file store drops the characters
// Windows forbids in a name before writing, so a program hidden behind one of them would have been written as a program.
for (const [name, written] of [
  ['evil.ex:e', 'evil.exe'], ['evil.exe?', 'evil.exe'], ['evil.exe|', 'evil.exe'], ['setup.l:nk', 'setup.lnk'],
  ['Show - 05.mkv.e"x"e', 'Show - 05.mkv.exe'], ['Show - 05.mkv.<scr>', 'Show - 05.mkv.scr'], ['run.b*at', 'run.bat'],
  ['Show - 05.mkv:evil.exe', 'Show - 05.mkvevil.exe'], ['evil.exe.:', 'evil.exe'], ['evil.exe :', 'evil.exe'],
  ['evil.ex\u0001e', 'evil.exe'], ['evil.ex\te', 'evil.exe'], ['Show/Subs/evil.p?s1', 'evil.ps1']
]) {
  assert.equal(writtenFileName(name), written, `${JSON.stringify(name)} is written as ${written}`)
  assert.equal(isDangerousTorrentFileName(name), true, `${JSON.stringify(name)} lands on disk as ${written}`)
}
// The same characters in an ordinary name change nothing about what it is.
for (const name of ['Show: The Movie - 01.mkv', 'What?! - 03 [1080p].mkv', 'Re:Zero - 45.ass', 'Show "Director\'s Cut".mkv', 'A|B - 02.mka',
  'Show - 01.mkv:', 'Fonts/Gandhi Sans <Bold>.ttf']) {
  assert.equal(isDangerousTorrentFileName(name), false, name)
}
assert.equal(writtenFileName('Show: The Movie - 01.mkv'), 'Show The Movie - 01.mkv')
// Every reader of a torrent's file list sees the hidden program: the names reported and the indexes left out of the download.
assert.deepEqual(findDangerousTorrentFiles([{ name: 'Show/01.mkv' }, { name: 'Show/01.mkv.ex:e' }, { name: 'Show/setup.l:nk' }]), ['01.mkv.ex:e', 'setup.l:nk'])
assert.deepEqual(dangerousTorrentFileIndexes([{ path: 'Show/01.mkv' }, { path: 'Show/01.mkv.ex:e' }, { path: 'Show/readme.txt' }, 'Show/evil.exe?']), [1, 3])

// Security audit 2026-11-11, second pass: a path is read the way the file store and Windows read it. A separator at the end is
// ignored, a last part that comes to nothing names nothing, `..` takes the part before it away: each of these lands as evil.exe.
for (const ext of ['exe', 'lnk', 'scr', 'bat', 'apk', 'sh']) {
  const n = `evil.${ext}`
  for (const path of [`${n}/`, `${n}\\`, `${n}//`, `${n}/.`, `${n}/x/..`, `${n}:/`, `${n}/:`, `${n}/ `, `${n}/\u0001`, `${n}/?`, `${n}/. .`, `sub/${n}/x/..`,
    `sub\\${n}\\`, `Show/${n}/`, `${n}/\\/`, `${n}/..:`.replace('..:', ':'), `C:/${n}`, `../../${n}`, `${n}.:`, `${n} :`]) {
    assert.equal(writtenFileName(path).toLowerCase(), n, `${JSON.stringify(path)} is written as ${n}`)
    assert.equal(isDangerousTorrentFileName(path), true, JSON.stringify(path))
  }
}
// The same shapes around a harmless file stay harmless, and a folder named like a program holds ordinary files.
for (const path of ['Show - 01.mkv/', 'Show/Show - 01.mkv\\', 'Show - 01.ass/.', 'evil.exe/video.txt', 'setup.exe/Show - 01.mkv', 'Show/x/../Show - 01.mkv', 'a.exe/../Show - 01.mkv']) {
  assert.equal(isDangerousTorrentFileName(path), false, path)
}
assert.equal(writtenFileName('a.exe/../Show - 01.mkv'), 'Show - 01.mkv')
assert.equal(writtenFileName('/'), '', 'a path with no name is no name, never the whole path')
assert.equal(writtenFileName('./.'), '')
assert.equal(isDangerousTorrentFileName('/'), false)
assert.deepEqual(dangerousTorrentFileIndexes([{ path: 'Show/01.mkv' }, { path: 'evil.exe/' }, { path: 'Show/evil.lnk\\' }, { path: 'evil.exe/readme.txt' }]), [1, 2])
// Names Windows opens as a device, not a file, whatever the extension.
for (const name of ['CON', 'NUL', 'COM1', 'LPT1', 'aux.ass', 'prn.ttf', 'CONIN$', 'CONOUT$', 'CON.mkv', 'nul.mkv', 'Show/COM1.mkv', 'CON .mkv', 'CON:.mkv', 'aux.eng.ass', 'LPT9.srt', 'con.']) {
  assert.equal(isDangerousTorrentFileName(name), true, name)
}
for (const name of ['Conan - 01.mkv', 'console.mkv', 'aux1.ass', 'COM10.mkv', 'nullpo.mkv', 'Show - CON.mkv', 'con/Show - 01.mkv', 'printer.ttf']) {
  assert.equal(isDangerousTorrentFileName(name), false, name)
}

// Stream names (security audit 2026-11-12). Windows reads `name:stream` as the file `name`: writing `evil.exe::$DATA` writes
// evil.exe, and `evil.exe:x` makes an empty evil.exe with the bytes hidden in it. The store drops colons from the LAST part only, so
// when the last part comes to nothing the part before it is written as it stands. Each of these lands as (or in) evil.<ext>.
for (const ext of ['exe', 'lnk', 'scr', 'bat', 'apk', 'sh']) {
  const n = `evil.${ext}`
  for (const path of [`${n}::$DATA/:`, `${n}::$data/?`, `${n}::$DATA/\u0001`, `sub/${n}::$DATA/:`, `${n}::$DATA/:/.`, `${n}::$DATA/:/`, `${n}::$DATA\\:`,
    `${n}.::$DATA/:`, `${n} ::$DATA/:`, `${n}::$DATA./:`, `${n}::$DATA /:`, `${n}:x/:`, `${n}:x:$DATA/:`, `${n}:/:`, `${n}::$INDEX_ALLOCATION/:`,
    `Show/a.mkv/../${n}::$DATA/:`, `${n}::$DATA/x/../:`, `${n}::$DATA/:..`.replace(':..', '<>')]) {
    assert.equal(writtenFileName(path).toLowerCase(), n, `${JSON.stringify(path)} is written as ${n}`)
    assert.equal(isDangerousTorrentFileName(path), true, JSON.stringify(path))
    assert.equal(writtenPathHasColon(path), true, JSON.stringify(path))
  }
  // A part after the last one that is `.` does not move which part the store strips: this is evil.<ext> too.
  assert.equal(isDangerousTorrentFileName(`Show/${n.replace('.', '.:')}/.`), true)
  assert.equal(isDangerousTorrentFileName(`Show/evil.${ext[0]}:${ext.slice(1)}/.`), true)
  // As the LAST part the same text loses its colons and is an odd, harmless name (the store's own doing).
  for (const path of [`${n}::$DATA`, `${n}::$DATA/`, `Show/${n}::$DATA`, `${n}::$DATA/x/..`]) {
    assert.equal(writtenFileName(path), `${n}$DATA`, path)
    assert.equal(isDangerousTorrentFileName(path), false, path)
    assert.equal(writtenPathHasColon(path), false, path)
  }
}
assert.deepEqual(dangerousTorrentFileIndexes([{ path: 'Show/Show - 01.mkv' }, { path: 'Show/evil.exe::$DATA/:' }, { path: 'Show/Show - 02.mkv' }, { path: 'Show/sub/evil.lnk:x/?' }]), [1, 3])
// A stream on a harmless file is judged as that file; the colon left in its path is what `writtenPathHasColon` reports.
for (const [path, name] of [['named.txt:x/:', 'named.txt'], ['a.txt:evil.exe/:', 'a.txt'], ['Show - 01.ass::$DATA/:', 'Show - 01.ass'], ['Re:Zero S1/Show - 01.mkv', 'Show - 01.mkv']]) {
  assert.equal(writtenFileName(path), name, path)
  assert.equal(isDangerousTorrentFileName(path), false, path)
  assert.equal(writtenPathHasColon(path), true, path)
}
// A colon in the last part is dropped by the store: no colon is left, and the name is read without it.
for (const [path, name] of [['Re:Zero - 01.mkv', 'ReZero - 01.mkv'], ['Show/Re:Zero - 01.ass', 'ReZero - 01.ass'], ['Show - 01.mkv', 'Show - 01.mkv'], ['Show/01.mkv/', '01.mkv']]) {
  assert.equal(writtenFileName(path), name, path)
  assert.equal(writtenPathHasColon(path), false, path)
}
assert.equal(writtenPathHasColon(''), false)
assert.equal(writtenPathHasColon('/'), false)

console.log('torrentSafety: all checks passed')
