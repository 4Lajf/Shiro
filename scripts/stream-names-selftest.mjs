// Stream names (security audit 2026-11-12, the bring-in re-attack). A release file whose path parts are ["evil.exe::$DATA", ":"]:
// the file store drops colons from the last part only, that part comes to nothing, and the store writes to the part before it as
// it stands, `...\evil.exe::$DATA`, which Windows opens as the ordinary file evil.exe. `evil.exe:x` makes an empty evil.exe with
// the bytes hidden in it.
//
// Checked here with the real libraries (parse-torrent builds the paths, fs-chunk-store makes the store's path) and the app's own
// functions, and with real writes of text bytes into a temp folder:
// - each form is refused by name, is listed as blocked, cannot be brought in, and the app's store never opens it;
// - a stream on a harmless file (`named.txt:x`) is never written or brought in on Windows either;
// - the plain store really writes the file before the colon (the hazard, shown with a .txt), the app's store writes nothing of it.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/stream-names-selftest.mjs
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import parseTorrent from 'parse-torrent'
import bencode from 'bencode'
import FSChunkStore from 'fs-chunk-store'
import UnsafeFileGuardStore, { storePathNamesStream } from '../client/lib/unsafeFileStore.js'
import { dangerousTorrentFileIndexes, isDangerousTorrentFileName, writtenFileName, writtenPathHasColon } from '../common/modules/torrentSafety.js'
import { otherFileRows, deliveredFiles, bringInAnswer, canBeBroughtIn } from '../common/modules/torrentSelection.js'

let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }
const WINDOWS = process.platform === 'win32'
const TOP = '[Grp] Show - 01'
const EP = '[Grp] Show - 01.mkv'
const EP2 = '[Grp] Show - 02.mkv'

/** A release of two episodes with one extra file between them, as the torrent library reads it. @param {string[]} extra the extra file's path parts */
async function release (extra) {
  const info = {
    name: Buffer.from(TOP),
    'piece length': 16384,
    pieces: Buffer.alloc(20),
    files: [{ length: 10, path: [Buffer.from(EP)] }, { length: 10, path: extra.map((part) => Buffer.from(part)) }, { length: 10, path: [Buffer.from(EP2)] }]
  }
  const parsed = await parseTorrent(bencode.encode({ info }))
  return parsed.files.map((file) => ({ path: file.path, name: file.name, length: file.length, offset: file.offset }))
}
const storeOf = (Store, files, dir) => new Store(16384, { files: files.map((file) => ({ ...file })), path: dir, length: 30, name: 'x' })
const lastPart = (storePath) => String(storePath).split(/[\\/]/).pop()
/** Every file under a folder with its bytes. @param {string} dir @returns {Array<[string, string]>} */
const onDisk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory()
  ? onDisk(path.join(dir, entry.name))
  : [[entry.name, statSync(path.join(dir, entry.name)).size ? readFileSync(path.join(dir, entry.name), 'latin1') : '']])
const put = (store, bytes) => new Promise((resolve) => store.put(0, bytes, (error) => resolve(error || null)))
const close = (store) => new Promise((resolve) => store.close(() => resolve()))
// The piece: ten A for the first episode, ten X for the extra file, ten B for the second episode.
const PIECE = Buffer.from('A'.repeat(10) + 'X'.repeat(10) + 'B'.repeat(10))

/** The forms the audit got through with, and the two it was less sure of. @param {string} n `evil.<ext>` */
const forms = (n) => [
  [`${n}::$DATA`, ':'], [`${n}::$data`, '?'], [`${n}::$DATA`, '\u0001'], [`${n}::$DATA/:`], ['sub', `${n}::$DATA`, ':'], [`${n}::$DATA`, ':', '.'], [`${n}::$DATA`, ':', ''],
  [`${n}.::$DATA`, ':'], [`${n} ::$DATA`, ':'],
  // a program-named file left empty, its bytes in a hidden stream
  [`${n}:x`, ':'], [`${n}:x:$DATA`, ':']
]

await ok('each stream form of a program is refused by name, listed as blocked, not bring-in-able, and never opened by the store', async () => {
  let checked = 0
  for (const ext of ['exe', 'lnk', 'scr', 'bat', 'apk', 'sh']) {
    const n = `evil.${ext}`
    for (const parts of forms(n)) {
      const label = JSON.stringify(parts)
      const files = await release(parts)
      const plain = storeOf(FSChunkStore, files, path.join(tmpdir(), 'shiru-stream-names-never-written'))
      // What the library would write to: a path whose last part still carries the colon, the program's name before it.
      assert.ok(new RegExp(`^evil\\.${ext}[. ]?:`, 'i').test(lastPart(plain.files[1].path)), `${label}: the store's path ends in ${lastPart(plain.files[1].path)}`)
      assert.equal(writtenFileName(files[1].path).toLowerCase(), n, label)
      assert.equal(isDangerousTorrentFileName(files[1].path), true, label)
      assert.deepEqual(dangerousTorrentFileIndexes(files), [1], label)
      const row = otherFileRows(files, [0]).rows.find((r) => r.index === 1)
      assert.deepEqual([row.state, row.name.toLowerCase(), row.broughtIn], ['blocked', n, false], label)
      assert.equal(bringInAnswer(files[1].path), 'no', label)
      assert.ok(!deliveredFiles(files, [0], { broughtIn: [1] }).has(1), `${label}: not held even when brought in`)
      assert.ok(!deliveredFiles(files, [0]).has(1), label)
      const guarded = storeOf(UnsafeFileGuardStore, files, path.join(tmpdir(), 'shiru-stream-names-never-written'))
      assert.deepEqual(guarded.refusedFileIndexes, [1], `${label}: the store refuses it`)
      assert.deepEqual(guarded.files.map((file) => lastPart(file.path)), [EP, EP2], `${label}: only the two episodes are the store's to write`)
      checked++
    }
  }
  assert.equal(checked, 66)
})

await ok('a stream on a harmless file: judged as that file, and on Windows never written and never brought in', async () => {
  for (const parts of [['named.txt:x', ':'], ['Show - 01.ass::$DATA', ':'], ['a.txt:evil.exe', ':'], ['notes.txt::$DATA/?']]) {
    const label = JSON.stringify(parts)
    const files = await release(parts)
    assert.equal(isDangerousTorrentFileName(files[1].path), false, `${label} is not a program by its name`)
    assert.equal(writtenPathHasColon(files[1].path), true, label)
    const store = storeOf(FSChunkStore, files, 'D:\\Downloads')
    assert.equal(storePathNamesStream(store.files[1].path, 'win32'), WINDOWS, `${label}: ${store.files[1].path}`)
    assert.equal(storePathNamesStream(store.files[1].path, 'linux'), false, 'elsewhere a colon is an ordinary character')
    // Windows: not bring-in-able, listed as blocked; elsewhere it is an ordinary file.
    assert.equal(canBeBroughtIn(files[1].path, { windows: true }), false, label)
    assert.equal(canBeBroughtIn(files[1].path, { windows: false }), true, label)
    if (WINDOWS) {
      assert.equal(otherFileRows(files, [0]).rows.find((r) => r.index === 1).state, 'blocked', label)
      assert.ok(!deliveredFiles(files, [0], { broughtIn: [1] }).has(1), label)
      assert.deepEqual(storeOf(UnsafeFileGuardStore, files, path.join(tmpdir(), 'shiru-stream-names-never-written')).refusedFileIndexes, [1], label)
    }
  }
  // The store's rule by itself: a colon in the LAST part of the path it made, after the drive letter.
  for (const [storePath, stream] of [['D:\\Downloads\\Show\\evil.exe::$DATA', true], ['D:\\Downloads\\Show\\named.txt:x', true], ['\\\\?\\D:\\Downloads\\x.txt:y', true],
    ['D:\\Downloads\\Show\\Show - 01.mkv', false], ['D:\\Downloads\\Re:Zero S1\\Show - 01.mkv', false], ['D:', false], ['D:\\', false], ['', false]]) {
    assert.equal(storePathNamesStream(storePath, 'win32'), stream, storePath)
  }
})

await ok('a folder with a colon (a real release can have one): its files keep their own names; on Windows they are not bring-in-able', async () => {
  const files = await release(['Re:Zero Extras', 'Show - 01.ass'])
  assert.equal(writtenFileName(files[1].path), 'Show - 01.ass')
  assert.equal(isDangerousTorrentFileName(files[1].path), false)
  assert.equal(canBeBroughtIn(files[1].path, { windows: false }), true, 'elsewhere it is brought in like any subtitle')
  assert.equal(canBeBroughtIn(files[1].path, { windows: true }), false, 'on Windows that folder cannot be made')
  // A colon in the file's own name is dropped by the store: an ordinary file everywhere.
  const named = await release(['Re:Zero - 01.ass'])
  assert.equal(writtenFileName(named[1].path), 'ReZero - 01.ass')
  assert.equal(canBeBroughtIn(named[1].path, { windows: true }), true)
})

if (WINDOWS) {
  await ok('on disk (Windows, text bytes): the plain store writes the file before the colon; the app\'s store writes nothing of it', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'shiru-stream-names-'))
    try {
      // The hazard, with a text file: the library alone writes named.txt with the extra file's bytes.
      const text = await release(['named.txt::$DATA', ':'])
      const plainDir = path.join(root, 'plain')
      const plain = storeOf(FSChunkStore, text, plainDir)
      assert.equal(await put(plain, PIECE), null)
      await close(plain)
      assert.deepEqual(onDisk(plainDir).sort(), [[EP, 'AAAAAAAAAA'], [EP2, 'BBBBBBBBBB'], ['named.txt', 'XXXXXXXXXX']], 'the library writes named.txt')

      // The app's store, same release: nothing of the extra file.
      for (const [name, parts] of [['text', ['named.txt::$DATA', ':']], ['hidden', ['named.txt:x', ':']], ['program', ['evil.exe::$DATA', ':']], ['dotted', ['evil.exe.::$DATA', ':']]]) {
        const dir = path.join(root, name)
        const store = storeOf(UnsafeFileGuardStore, await release(parts), dir)
        assert.equal(await put(store, PIECE), null, name)
        await close(store)
        const written = onDisk(dir).sort()
        assert.deepEqual(written, [[EP, 'AAAAAAAAAA'], [EP2, 'BBBBBBBBBB']], `${name}: only the two episodes are on disk`)
        assert.ok(!written.some(([, bytes]) => bytes.includes('X')), `${name}: none of the extra file's bytes anywhere`)
      }
    } finally {
      if (path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith('shiru-stream-names-')) rmSync(root, { recursive: true, force: true })
    }
  })
} else {
  console.log('  (the on-disk check is for Windows; skipped here)')
}

console.log(`stream-names selftest: ${passed} passed`)
process.exit(0)
