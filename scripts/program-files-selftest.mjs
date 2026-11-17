/**
 * A release's row says when it holds program files (5.21, R456): the server's scan (`dangerousFiles`) reaches the card unchanged
 * (rankedModal.js) and the row's words count them and name their kinds; a row the server did not scan, or with none, says nothing.
 *
 * Run: node --experimental-default-type=module scripts/program-files-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { programFilesNote } from '../common/modules/seasonal/grab/programFilesWords.js'

assert.equal(programFilesNote(null), null, 'not scanned: nothing said')
assert.equal(programFilesNote(undefined), null)
assert.equal(programFilesNote([]), null, 'scanned, none: nothing said')
assert.equal(programFilesNote(['', 3, null]), null)

// The served row of 3.14: two .bat files in a 59-file pack.
const two = programFilesNote(['Show [BD]/Fonts/install.bat', 'Show [BD]/extras/run.BAT'])
assert.equal(two.line, 'Has 2 program files (.bat). Shiru never downloads them.')
assert.equal(two.files, 'install.bat\nrun.BAT')
assert.equal(programFilesNote(['setup.exe']).line, 'Has 1 program file (.exe). Shiru never downloads it.')
assert.equal(programFilesNote(['a.exe', 'b.dll', 'c.bat', 'd.scr']).line, 'Has 4 program files (.bat, .dll, .exe, …). Shiru never downloads them.')
const many = programFilesNote(Array.from({ length: 13 }, (_, i) => `f${i}.dll`))
assert.ok(many.files.endsWith('…and 3 more') && many.files.split('\n').length === 11, many.files)
assert.equal(programFilesNote(['README']).line, 'Has 1 program file. Shiru never downloads it.')

// The card reads it from the row; the row carries the server's list as it came.
const card = readFileSync(new URL('../common/modals/torrent/components/TorrentCard.svelte', import.meta.url), 'utf8')
assert.match(card, /<ProgramFilesNote files=\{result\.dangerousFiles\} \/>/)
const note = readFileSync(new URL('../common/modals/torrent/components/ProgramFilesNote.svelte', import.meta.url), 'utf8')
assert.match(note, /programFilesNote\(files\)/)
assert.match(note, /\{note\.line\}/)
assert.match(readFileSync(new URL('../common/modules/seasonal/grab/rankedModal.js', import.meta.url), 'utf8'), /dangerousFiles: Array\.isArray\(row\?\.dangerousFiles\) \? row\.dangerousFiles : null/)

console.log('program-files-selftest: ok')
