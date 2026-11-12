// Places a release must not write to inside the download folder (client/lib/writePlaces.js; security audit 2026-11-12, third
// re-attack): the app's own cache folder, and on Windows anything that already exists there reached by its short name
// ("SHIRU-~1" opens "shiru-cache"). Judged on disk, so this test writes into a temp download folder with the real libraries
// (parse-torrent builds the paths, the app's store writes) and looks at what is there afterwards. Text bytes only.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/write-places-selftest.mjs
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, rmdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import parseTorrent from 'parse-torrent'
import bencode from 'bencode'
import FSChunkStore from 'fs-chunk-store'
import UnsafeFileGuardStore from '../client/lib/unsafeFileStore.js'
import { refusedWritePlaces, CACHE_FOLDER_NAME } from '../client/lib/writePlaces.js'

let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }
const WINDOWS = process.platform === 'win32'
/** File systems that take "Shiru-Cache" for "shiru-cache". */
const FOLDS_CASE = WINDOWS || process.platform === 'darwin'

const root = mkdtempSync(path.join(tmpdir(), 'shiru-write-places-'))
const downloads = path.join(root, 'downloads')
const elsewhere = path.join(root, 'elsewhere')
const cache = path.join(downloads, CACHE_FOLDER_NAME)
const RECORD = 'a'.repeat(40)
const OTHER = 'Other Show [1080p]'
const OTHER_FILE = 'Other Show - 01 [1080p].mkv'
/** Links made by this test, taken away one by one before the folder is removed (never followed by a recursive delete). */
const links = []

/** A release with these files (each 10 bytes), as the torrent library reads it. @param {string} top @param {string[][]} files */
async function release (top, files) {
  const info = { name: Buffer.from(top), 'piece length': 16384, pieces: Buffer.alloc(20), files: files.map((parts) => ({ length: 10, path: parts.map((part) => Buffer.from(part)) })) }
  const parsed = await parseTorrent(bencode.encode({ info }))
  return parsed.files.map((file) => ({ path: file.path, name: file.name, length: file.length, offset: file.offset }))
}
const storeOf = (Store, files) => new Store(16384, { files: files.map((file) => ({ ...file })), path: downloads, length: files.length * 10, name: 'x' })
const put = (store, bytes) => new Promise((resolve) => store.put(0, bytes, (error) => resolve(error || null)))
const close = (store) => new Promise((resolve) => store.close(() => resolve()))
/** Write a release through a store: every file gets ten letters X. @returns {Promise<number[]>} the store's refused indexes (none for the plain store) */
async function write (Store, files) {
  const store = storeOf(Store, files)
  await put(store, Buffer.from('X'.repeat(files.length * 10)))
  await close(store)
  return store.refusedFileIndexes || []
}
/** Every file under a folder with its bytes, by path from that folder. */
const tree = (dir, from = dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory()
  ? tree(path.join(dir, entry.name), from)
  : [[path.relative(from, path.join(dir, entry.name)).split(path.sep).join('/'), readFileSync(path.join(dir, entry.name), 'latin1')]]).sort()
/** The short name Windows keeps for an entry, or null (none kept on this drive, or not Windows). */
function shortNameOf (folder, longName) {
  if (!WINDOWS) return null
  const stem = longName.replace(/[ .\[\]+,;=]/g, '').slice(0, 6).toUpperCase()
  const ext = path.extname(longName).slice(0, 4).toUpperCase()
  for (let n = 1; n <= 4; n++) {
    const candidate = `${stem}~${n}${ext}`
    const full = path.join(folder, candidate)
    if (existsSync(full) && path.basename(realpathSync.native(full)) === longName && !readdirSync(folder).includes(candidate)) return candidate
  }
  return null
}

try {
  // The download folder as the app leaves it: its cache with one saved record, and another download.
  mkdirSync(cache, { recursive: true })
  mkdirSync(path.join(downloads, OTHER))
  mkdirSync(elsewhere)
  writeFileSync(path.join(cache, RECORD), 'the app\'s own record')
  writeFileSync(path.join(downloads, OTHER, OTHER_FILE), 'the other download')
  const before = () => ({ cache: tree(cache), other: tree(path.join(downloads, OTHER)) })
  const untouched = before()
  const cacheShort = shortNameOf(downloads, CACHE_FOLDER_NAME)
  const otherShort = shortNameOf(downloads, OTHER)
  const otherFileShort = shortNameOf(path.join(downloads, OTHER), OTHER_FILE)

  await ok('an ordinary release is written whole: into a new folder, and into a folder of its own name that exists already', async () => {
    assert.deepEqual(await write(UnsafeFileGuardStore, await release('New Show [1080p]', [['New Show - 01.mkv'], ['Subs', 'New Show - 01.ass']])), [])
    assert.deepEqual(tree(path.join(downloads, 'New Show [1080p]')), [['New Show - 01.mkv', 'XXXXXXXXXX'], ['Subs/New Show - 01.ass', 'XXXXXXXXXX']])
    // Added again later with one more file (the folder and a file are there already, under these very names).
    assert.deepEqual(await write(UnsafeFileGuardStore, await release('New Show [1080p]', [['New Show - 01.mkv'], ['New Show - 02.mkv']])), [])
    assert.ok(existsSync(path.join(downloads, 'New Show [1080p]', 'New Show - 02.mkv')))
    assert.deepEqual(before(), untouched)
  })

  await ok('a release named like the app\'s cache folder writes nothing there, however the name is spelled', async () => {
    const spellings = [CACHE_FOLDER_NAME, ...(FOLDS_CASE ? ['Shiru-Cache', 'SHIRU-CACHE'] : []), ...(cacheShort ? [cacheShort, cacheShort.toLowerCase()] : [])]
    for (const top of spellings) {
      const files = await release(top, [[RECORD], ['b'.repeat(40)], ['deep', 'c'.repeat(40)]])
      assert.deepEqual(await write(UnsafeFileGuardStore, files), [0, 1, 2], `${top}: every file refused`)
      assert.deepEqual(before(), untouched, `${top}: the cache holds what it held, and nothing more`)
    }
    // One level down too, and a single file that takes the folder's own name.
    assert.deepEqual(await write(UnsafeFileGuardStore, await release(CACHE_FOLDER_NAME, [['x', '..', RECORD]])), [0])
    assert.deepEqual(before(), untouched)
    console.log(`     spellings tried: ${spellings.join(', ')}${cacheShort ? '' : ' (this drive keeps no short names, or this is not Windows)'}`)
  })

  await ok('a link inside the download folder that leads into the cache is the cache; one that leads elsewhere is the viewer\'s own', async () => {
    try {
      symlinkSync(cache, path.join(downloads, 'Sneaky'), 'junction'); links.push(path.join(downloads, 'Sneaky'))
      symlinkSync(elsewhere, path.join(downloads, 'Linked'), 'junction'); links.push(path.join(downloads, 'Linked'))
    } catch (error) {
      console.log(`     (no link could be made here: ${error.code}; skipped)`)
      return
    }
    assert.deepEqual(await write(UnsafeFileGuardStore, await release('Sneaky', [[RECORD], ['new-record']])), [0, 1])
    assert.deepEqual(before(), untouched)
    assert.deepEqual(await write(UnsafeFileGuardStore, await release('Linked', [['Linked Show - 01.mkv'], ['Linked Show - 02.mkv']])), [], 'listed under its own name: left alone')
    assert.deepEqual(tree(elsewhere), [['Linked Show - 01.mkv', 'XXXXXXXXXX'], ['Linked Show - 02.mkv', 'XXXXXXXXXX']])
  })

  if (otherShort && otherFileShort && cacheShort) {
    await ok('Windows short names: the library alone writes through them; the app\'s store refuses the file', async () => {
      // The hazard, shown on a copy of the other download: its file is overwritten through the folder's short name.
      const copy = 'Copy Show [1080p]'
      mkdirSync(path.join(downloads, copy))
      writeFileSync(path.join(downloads, copy, 'Copy Show - 01.mkv'), 'the copy')
      const copyShort = shortNameOf(downloads, copy)
      assert.ok(copyShort, 'the copy has a short name')
      await write(FSChunkStore, await release(copyShort, [['Copy Show - 01.mkv']]))
      assert.deepEqual(tree(path.join(downloads, copy)), [['Copy Show - 01.mkv', 'XXXXXXXXXX']], 'the plain store overwrote it through the short name')

      // The app's store: another download's folder by its short name, and its file by the file's short name.
      assert.deepEqual(await write(UnsafeFileGuardStore, await release(otherShort, [[OTHER_FILE], ['planted.txt']])), [0, 1])
      assert.deepEqual(await write(UnsafeFileGuardStore, await release(OTHER, [[otherFileShort], ['Other Show - 02 [1080p].mkv']])), [0], 'the file reached by its short name is refused; the new file beside it is not')
      assert.equal(readFileSync(path.join(downloads, OTHER, OTHER_FILE), 'latin1'), 'the other download', 'the other download\'s file is as it was')
      assert.ok(!existsSync(path.join(downloads, OTHER, 'planted.txt')))
      assert.deepEqual(before().cache, untouched.cache)
      console.log(`     short names here: ${cacheShort}, ${otherShort}, ${otherFileShort}`)
    })
  } else {
    console.log('  (no Windows short names on this drive: that check is skipped)')
  }

  await ok('what it costs: the time to judge 2,000 files of one release is printed, and stays within seconds', async () => {
    const many = Array.from({ length: 2000 }, (_, i) => path.join(downloads, 'Big Pack', `Season ${1 + (i % 4)}`, `Big Pack - ${String(i).padStart(4, '0')}.mkv`))
    let from = performance.now()
    assert.deepEqual(refusedWritePlaces(many, downloads), [])
    const fresh = performance.now() - from
    // The same once its folders exist (a release added again): one look and one listing per folder.
    for (let s = 1; s <= 4; s++) mkdirSync(path.join(downloads, 'Big Pack', `Season ${s}`), { recursive: true })
    from = performance.now()
    assert.deepEqual(refusedWritePlaces(many, downloads), [])
    const again = performance.now() - from
    console.log(`     2,000 files: ${fresh.toFixed(0)} ms into a new folder, ${again.toFixed(0)} ms into folders that exist`)
    assert.ok(fresh < 5000 && again < 5000)
    assert.deepEqual(refusedWritePlaces([], downloads), [])
    assert.deepEqual(refusedWritePlaces(many.slice(0, 3), ''), [], 'no download folder: nothing to judge')
  })

  console.log(`write-places selftest: ${passed} passed`)
} finally {
  // Links first, each by itself and never followed; then the test's own folder.
  for (const link of links) { try { rmdirSync(link) } catch (_) {} }
  const leftLinks = existsSync(downloads) ? readdirSync(downloads, { withFileTypes: true }).filter((entry) => entry.isSymbolicLink()) : []
  if (!leftLinks.length && path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith('shiru-write-places-')) rmSync(root, { recursive: true, force: true })
  else if (leftLinks.length) console.error(`left in place (a link is still inside): ${root}`)
}
process.exit(0)
