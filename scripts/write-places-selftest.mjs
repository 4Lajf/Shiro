// Places a release must not write to inside the download folder (client/lib/writePlaces.js; security audit 2026-11-12, third
// re-attack): the app's own cache folder, and on Windows anything that already exists there reached by its short name
// ("SHIRO-~1" opens "shiro-cache"). Judged on disk, so this test writes into a temp download folder with the real libraries
// (parse-torrent builds the paths, the app's store writes) and looks at what is there afterwards. Text bytes only.
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/write-places-selftest.mjs
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, rmdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import parseTorrent from 'parse-torrent'
import bencode from 'bencode'
import FSChunkStore from 'fs-chunk-store'
import UnsafeFileGuardStore from '../client/lib/unsafeFileStore.js'
import { refusedWritePlaces, protectWritePlace, protectedWritePlaces, CACHE_FOLDER_NAME } from '../client/lib/writePlaces.js'
import { diskPath, filesOnDisk, removeTorrentFiles } from '../client/lib/torrentFiles.js'
import Cache from '../client/lib/torrentcache.js'

let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }
const WINDOWS = process.platform === 'win32'
/** File systems that take "Shiro-Cache" for "shiro-cache". */
const FOLDS_CASE = WINDOWS || process.platform === 'darwin'

const root = mkdtempSync(path.join(tmpdir(), 'shiro-write-places-'))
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
const storeOf = (Store, files, folder = downloads) => new Store(16384, { files: files.map((file) => ({ ...file })), path: folder, length: files.length * 10, name: 'x' })
const put = (store, bytes) => new Promise((resolve) => store.put(0, bytes, (error) => resolve(error || null)))
const close = (store) => new Promise((resolve) => store.close(() => resolve()))
/** Write a release through a store: every file gets ten letters X. @returns {Promise<number[]>} the store's refused indexes (none for the plain store) */
async function write (Store, files, folder = downloads) {
  const store = storeOf(Store, files, folder)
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
    const spellings = [CACHE_FOLDER_NAME, ...(FOLDS_CASE ? ['Shiro-Cache', 'SHIRO-CACHE'] : []), ...(cacheShort ? [cacheShort, cacheShort.toLowerCase()] : [])]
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

  await ok('a release written under a PARENT of the download folder (AutoGrab\'s own folder) is kept out of the cache the engine made', async () => {
    // AutoGrab's folder is `root`, the download folder from Settings is `root/downloads`: the cache is "downloads/shiro-cache" from there.
    const top = path.basename(downloads)
    const files = await release(top, [[CACHE_FOLDER_NAME, RECORD], [CACHE_FOLDER_NAME, 'planted'], ['Show - 01.mkv']])
    const paths = files.map((file) => path.join(root, file.path))
    // The hazard, as the audit measured it: judged from the folder the release is written to alone, the cache is not seen.
    assert.deepEqual(refusedWritePlaces(paths, root, { protectedFolders: [] }), [], 'without the engine\'s word the two files are let through')
    // The engine tells every cache folder it makes (torrentcache.js does, when the cache is made).
    const made = new Cache(downloads)
    assert.equal(await made.cacheFolder, cache)
    assert.ok(protectedWritePlaces().includes(path.resolve(cache)), 'the cache folder is registered by its whole path')
    assert.deepEqual(refusedWritePlaces(paths, root), [0, 1])
    assert.deepEqual(await write(UnsafeFileGuardStore, files, root), [0, 1], 'the store refuses both; the episode beside them is written')
    assert.deepEqual(before().cache, untouched.cache, 'the cache holds what it held, and nothing more')
    assert.ok(existsSync(path.join(downloads, 'Show - 01.mkv')))
    // By another spelling of the way there too (letter case; on Windows the short name of the download folder or of the cache).
    const downloadsShort = shortNameOf(root, top)
    for (const [first, second] of [...(FOLDS_CASE ? [[top.toUpperCase(), 'SHIRO-CACHE']] : []), ...(downloadsShort ? [[downloadsShort, CACHE_FOLDER_NAME]] : []), ...(cacheShort ? [[top, cacheShort]] : [])]) {
      assert.deepEqual(await write(UnsafeFileGuardStore, await release(first, [[second, RECORD], [second, 'planted']]), root), [0, 1], `${first}/${second}`)
      assert.deepEqual(before().cache, untouched.cache, `${first}/${second}`)
    }
    // A cache folder the viewer has moved away from stays kept out of; a folder that was never a cache is not.
    const old = path.join(root, 'old-downloads')
    mkdirSync(path.join(old, 'kept'), { recursive: true })
    protectWritePlace(path.join(old, 'kept'))
    protectWritePlace('not a whole path')
    assert.deepEqual(refusedWritePlaces([path.join(old, 'kept', 'x'), path.join(old, 'free', 'x')], old), [0])
    assert.ok(!protectedWritePlaces().includes(path.resolve('not a whole path')))
  })

  await ok('a place that was not there when the download was added is looked at again before its first bytes are written', async () => {
    // Added while "Later" does not exist: nothing to refuse yet.
    const files = await release('Later', [[RECORD], ['Later - 01.mkv']])
    const store = storeOf(UnsafeFileGuardStore, files)
    assert.deepEqual(store.refusedFileIndexes, [])
    // Before anything of it is written, "Later" comes to be a link into the app's cache.
    try {
      symlinkSync(cache, path.join(downloads, 'Later'), 'junction'); links.push(path.join(downloads, 'Later'))
    } catch (error) {
      console.log(`     (no link could be made here: ${error.code}; skipped)`)
      await close(store)
      return
    }
    const error = await put(store, Buffer.from('X'.repeat(20)))
    assert.match(String(error?.message), /was stopped: ".+" would have been written over something that is not its own/, 'the write is refused, in words the viewer can read')
    assert.deepEqual(before().cache, untouched.cache, 'the cache holds what it held')
    assert.ok(!existsSync(path.join(cache, 'Later - 01.mkv')), 'the file beside it is not written either: the download is stopped')
    assert.ok(await put(store, Buffer.from('X'.repeat(20))), 'and stays stopped')
    await close(store)
    assert.deepEqual(before().cache, untouched.cache)
    // Added again, the release is judged from the start: the files that would land in the cache are left out.
    assert.deepEqual(storeOf(UnsafeFileGuardStore, files).refusedFileIndexes, [0, 1])

    if (WINDOWS) {
      // A short name that opens nothing when the download is added, and another download's folder by the time it writes.
      const late = 'Latecomer Show [1080p]'
      const guess = 'LATECO~1'
      const sneaky = await release(guess, [['Latecomer - 01.mkv']])
      const waiting = storeOf(UnsafeFileGuardStore, sneaky)
      assert.deepEqual(waiting.refusedFileIndexes, [], 'nothing is there yet')
      mkdirSync(path.join(downloads, late))
      writeFileSync(path.join(downloads, late, 'Latecomer - 01.mkv'), 'the latecomer')
      if (shortNameOf(downloads, late) === guess) {
        assert.ok(await put(waiting, Buffer.from('X'.repeat(10))), 'refused at the first write')
        assert.equal(readFileSync(path.join(downloads, late, 'Latecomer - 01.mkv'), 'latin1'), 'the latecomer')
        console.log(`     a short name that came to be another download's folder after the add: ${guess}`)
      } else {
        console.log('     (this drive gave the new folder another short name: that part is skipped)')
      }
      await close(waiting)
    }
  })

  await ok('no folder is made for a file that is only read: a release of many folders makes none of them when it is added', async () => {
    // When a download is added the engine reads every piece (to find what is on disk already). The library makes a file's
    // folder before it opens the file, also for a read.
    const get = (store) => new Promise((resolve) => store.get(0, (error) => resolve(error || null)))
    const many = await release('Many Folders', Array.from({ length: 30 }, (_, i) => [`folder ${i}`, `file ${i}.mkv`]))
    const hazardFolder = path.join(root, 'plain-many')
    const plain = storeOf(FSChunkStore, many, hazardFolder)
    await get(plain)
    await close(plain)
    assert.equal(readdirSync(path.join(hazardFolder, 'Many Folders')).length, 30, 'the plain store made all 30 folders for one read')
    // The app's store: the read fails as "not there" and makes nothing.
    const store = storeOf(UnsafeFileGuardStore, many)
    const error = await get(store)
    assert.equal(error?.code, 'ENOENT')
    assert.ok(!existsSync(path.join(downloads, 'Many Folders')), 'nothing was made')
    // A write makes the folders it needs, and what was written reads back.
    assert.equal(await put(store, Buffer.from('X'.repeat(300))), null)
    assert.equal(readdirSync(path.join(downloads, 'Many Folders')).length, 30)
    assert.equal(await get(store), null, 'and is read back')
    await close(store)
    // A file that was there when the download was added is read as before.
    const again = storeOf(UnsafeFileGuardStore, many)
    assert.equal(await get(again), null)
    await close(again)
    // An empty file among them is made by the write of the piece it lies in, like the others.
    const withEmpty = [{ path: path.join('Empty Pack', 'a.mkv'), name: 'a.mkv', length: 10, offset: 0 }, { path: path.join('Empty Pack', 'sub', 'empty.txt'), name: 'empty.txt', length: 0, offset: 10 }, { path: path.join('Empty Pack', 'b.mkv'), name: 'b.mkv', length: 10, offset: 10 }]
    const holey = new UnsafeFileGuardStore(16384, { files: withEmpty.map((file) => ({ ...file })), path: downloads, length: 20, name: 'x' })
    assert.equal((await get(holey))?.code, 'ENOENT')
    assert.ok(!existsSync(path.join(downloads, 'Empty Pack')))
    assert.equal(await put(holey, Buffer.from('Y'.repeat(20))), null)
    assert.equal(await get(holey), null)
    await close(holey)
    assert.deepEqual(tree(path.join(downloads, 'Empty Pack')), [['a.mkv', 'YYYYYYYYYY'], ['b.mkv', 'YYYYYYYYYY'], ['sub/empty.txt', '']])
  })

  await ok('a release whose name begins with dots is an ordinary one: found, judged and deleted like any other', async () => {
    const top = '...Dots [1080p]'
    const files = await release(top, [['..Dots - 01.mkv']])
    assert.deepEqual(await write(UnsafeFileGuardStore, files), [])
    assert.equal(diskPath(downloads, files[0].path), path.join(downloads, top, '..Dots - 01.mkv'))
    assert.equal(await filesOnDisk(downloads, files, [0]), true)
    mkdirSync(path.join(downloads, top, OTHER))
    const short = shortNameOf(path.join(downloads, top), OTHER)
    if (short) assert.deepEqual(refusedWritePlaces([path.join(downloads, top, short, 'x.mkv')], downloads), [0], 'another spelling of a folder in it is seen')
    rmdirSync(path.join(downloads, top, OTHER))
    assert.deepEqual(await removeTorrentFiles(downloads, files), { removed: 1, failed: [] })
    assert.ok(!existsSync(path.join(downloads, top)))
    for (const outside of ['../x.mkv', '..', 'a/../../x.mkv']) assert.equal(diskPath(downloads, outside), null, outside)
  })

  await ok('a release that names the app\'s own records deletes none of them, nor a file it only reaches by another name', async () => {
    const records = ['finished.json', RECORD]
    const files = await release(CACHE_FOLDER_NAME, [['Show - 01.mkv'], ...records.map((name) => [name])])
    const before = new Map(records.map((name) => [name, existsSync(path.join(cache, name)) ? readFileSync(path.join(cache, name)) : null]))
    mkdirSync(cache, { recursive: true })
    for (const name of records) writeFileSync(path.join(cache, name), 'record')
    assert.deepEqual(await removeTorrentFiles(downloads, files), { removed: 0, failed: [] })
    for (const name of records) assert.equal(readFileSync(path.join(cache, name), 'utf8'), 'record', name)
    for (const [name, bytes] of before) bytes ? writeFileSync(path.join(cache, name), bytes) : rmSync(path.join(cache, name))
    mkdirSync(path.join(downloads, OTHER), { recursive: true })
    const own = path.join(downloads, OTHER, 'Kept Long Name Of Another - 01.mkv')
    writeFileSync(own, 'other')
    const short = shortNameOf(path.join(downloads, OTHER), path.basename(own))
    if (short) assert.deepEqual(await removeTorrentFiles(downloads, await release(OTHER, [[short], ['Show - 02.mkv']])), { removed: 0, failed: [] })
    assert.equal(readFileSync(own, 'utf8'), 'other')
    rmSync(own)
  })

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
  if (!leftLinks.length && path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith('shiro-write-places-')) rmSync(root, { recursive: true, force: true })
  else if (leftLinks.length) console.error(`left in place (a link is still inside): ${root}`)
}
process.exit(0)
