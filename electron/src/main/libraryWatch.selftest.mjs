// The watch on the Library's folders (libraryWatch.js): with a stand-in for the system's watch and its file sizes, and once
// with the real ones on a real temporary folder.
// Run: node --experimental-default-type=module electron/src/main/libraryWatch.selftest.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { makeLibraryWatch, MOST_WATCHED } from './libraryWatch.js'

const A = path.resolve(os.tmpdir(), 'shiro-watch-a')
const B = path.resolve(os.tmpdir(), 'shiro-watch-b')
/**
 * The system, as the app uses it: node:fs `watch(folder, options, listener)` returning something with close and on, and
 * `stat(file)` answering with a size or failing for a file that is not there. `sizes` is what is on the disk.
 */
function system () {
  const open = new Map()
  const closed = []
  const sizes = new Map()
  const watch = (root, options, listener) => {
    if (root.includes('not-there')) throw Object.assign(new Error('no such folder'), { code: 'ENOENT' })
    const watcher = { options, listener, close: () => { closed.push(root); open.delete(root) }, on: (name, fn) => { watcher[name] = fn } }
    open.set(root, watcher)
    return watcher
  }
  /** A folder is there while a file is in it. */
  const list = async (folder) => [...sizes.keys()].filter((file) => file.startsWith(folder + path.sep))
  const stat = async (file) => {
    if (!sizes.has(file) && (await list(file)).length) return { size: 0, isDirectory: () => true }
    if (!sizes.has(file)) throw Object.assign(new Error('no such file'), { code: 'ENOENT' })
    return { size: sizes.get(file) }
  }
  /** A file appears with this size (or goes, with none), and the system says so. */
  const put = (root, file, size) => {
    if (size === undefined) sizes.delete(path.join(root, file)); else sizes.set(path.join(root, file), size)
    open.get(root)?.listener('rename', file)
  }
  return { watch, stat, list, open, closed, sizes, put, event: (root, type, file) => open.get(root)?.listener(type, file) }
}
// With `settleMs` 50 a finished file is told of after two looks, a little over 100 ms; this is well past that.
const SOON = 400
/**
 * Waits until `said()` reaches `count` (up to 10 s, for a busy machine), then a while longer so a telling too many would show.
 * A count still short after 10 s is left for the assertion that follows to name.
 */
async function toldOf (said, count) {
  for (let waited = 0; waited < 10_000 && said() < count; waited += 20) await sleep(20)
  await sleep(SOON)
}

// A video file appears: said once, when the files were finished.
{
  const s = system()
  let said = 0
  const w = makeLibraryWatch({ onChange: () => said++, watch: s.watch, stat: s.stat, settleMs: 50, apartMs: 0 })
  assert.deepEqual(w.set([A, B, A, '', null, 'relative/folder', 7]), [A, B], 'the folders named, each once; nothing that is not a full path')
  assert.deepEqual([s.open.get(A).options.recursive, s.open.get(A).options.persistent], [true, false], 'folders inside are watched too, and the watch never keeps the app open')
  s.put(A, 'Show/Show - 03.mkv', 700)
  s.put(A, 'Show/Show - 04.mkv', 700)
  s.put(B, 'Other - 01.MP4', 300)
  assert.equal(said, 0, 'not at once')
  await toldOf(() => said, 1)
  assert.equal(said, 1, 'three files, one telling')
  // Writing to a file that was not new, and files that are no videos, are not news.
  s.event(A, 'change', 'Show/Show - 03.mkv')
  s.put(A, 'Show/Show - 05.mkv.part', 100)
  s.put(A, 'Show/cover.jpg', 100)
  s.event(A, 'rename', null)
  s.sizes.set(path.join(A, 'Notes', 'readme.txt'), 1)
  s.event(A, 'rename', 'Notes') // a folder with no video in it
  await sleep(SOON)
  assert.equal(said, 1)
  // A file that goes is news too (the Library drops it).
  s.put(A, 'Show/Show - 03.mkv', undefined)
  await toldOf(() => said, 2)
  assert.equal(said, 2)
  // Other folders named: the old ones are let go, the ones that stay are not opened twice.
  const listenerOfA = s.open.get(A).listener
  s.put(A, 'Show/Show - 06.mkv', 700)
  assert.deepEqual(w.set([B]), [B])
  assert.deepEqual(s.closed, [A])
  listenerOfA('rename', 'Show/Show - 07.mkv')
  await sleep(SOON)
  assert.equal(said, 2, 'a folder no longer watched says nothing, not even of a file it was waiting for')
  // A folder that is not there is left out, and the others are watched all the same.
  const missing = path.resolve(os.tmpdir(), 'not-there')
  assert.deepEqual(w.set([missing, B, A]), [B, A])
  // A watch that breaks (the folder was removed, the drive unplugged) is let go without a crash.
  s.open.get(A).error(new Error('gone'))
  assert.deepEqual(w.watched(), [B])
  // Closing: nothing is said afterwards, every watch is closed.
  s.put(B, 'Other - 02.mkv', 300)
  w.close()
  await sleep(SOON)
  assert.equal(said, 2)
  assert.deepEqual(w.watched(), [])
  assert.deepEqual(w.set([A]), [], 'and nothing is watched again')
}
// A file still being written is waited for: told of when it is finished, not while it grows.
{
  const s = system()
  let said = 0
  const w = makeLibraryWatch({ onChange: () => said++, watch: s.watch, stat: s.stat, settleMs: 50, apartMs: 0 })
  w.set([A])
  const file = path.join(A, 'Show - 08.mkv')
  // A copy from another drive: the name appears, then the system says "changed" as it is written.
  s.put(A, 'Show - 08.mkv', 10)
  for (let i = 0; i < 12; i++) { await sleep(25); s.sizes.set(file, 10 + i * 100); s.event(A, 'change', 'Show - 08.mkv') }
  assert.equal(said, 0, 'not while the system says it is being written')
  // A program that writes without the system saying so (the writes sit in memory): the size still grows between two looks.
  for (let i = 0; i < 12; i++) { await sleep(25); s.sizes.set(file, 2000 + i * 100) }
  assert.equal(said, 0, 'not while it grows')
  await toldOf(() => said, 1)
  assert.equal(said, 1, 'told of once it stopped growing')
  w.close()
}
// Files that come together are told of together, also when the looks at them take uneven times (the first look at each file
// slow, the next fast, as on a busy machine): one telling, not a second one for the file looked at last.
{
  const s = system()
  const looked = new Set()
  const stat = async (file) => {
    if (!looked.has(file)) { looked.add(file); await sleep(5) }
    return s.stat(file)
  }
  let said = 0
  const w = makeLibraryWatch({ onChange: () => said++, watch: s.watch, stat, settleMs: 50, apartMs: 0 })
  w.set([A])
  s.put(A, 'Burst - 01.mkv', 700)
  s.put(A, 'Burst - 02.mkv', 700)
  s.put(A, 'Burst - 03.mkv', 700)
  await toldOf(() => said, 1)
  assert.equal(said, 1, 'three files looked at unevenly, one telling')
  w.close()
}
// One long download does not hold back the news of another file.
{
  const s = system()
  let said = 0
  const w = makeLibraryWatch({ onChange: () => said++, watch: s.watch, stat: s.stat, settleMs: 50, apartMs: 0 })
  w.set([A])
  s.put(A, 'Long - 01.mkv', 1)
  let writing = true
  const long = (async () => { for (let i = 2; writing; i++) { await sleep(20); s.sizes.set(path.join(A, 'Long - 01.mkv'), i); s.event(A, 'change', 'Long - 01.mkv') } })()
  await sleep(100)
  s.put(A, 'Show - 09.mkv', 700)
  await toldOf(() => said, 1)
  assert.equal(said, 1, 'the finished file was told of while the other is still written')
  await sleep(SOON)
  assert.equal(said, 1, 'and the one still written was not')
  writing = false
  await long
  await toldOf(() => said, 2)
  assert.equal(said, 2, 'until it was finished')
  w.close()
}
// Files that keep arriving are still told of, but not more often than the least time between two tellings.
{
  const s = system()
  const told = []
  const start = Date.now()
  const w = makeLibraryWatch({ onChange: () => told.push(Date.now() - start), watch: s.watch, stat: s.stat, settleMs: 20, apartMs: 1500 })
  w.set([A])
  s.put(A, 'a.mkv', 1)
  for (let waited = 0; waited < 3000 && told.length === 0; waited += 20) await sleep(20)
  assert.equal(told.length, 1)
  s.put(A, 'b.mkv', 1)
  await sleep(700)
  assert.equal(told.length, 1, 'the second telling waits for its turn')
  for (let waited = 0; waited < 5000 && told.length === 1; waited += 20) await sleep(20)
  assert.equal(told.length, 2)
  assert.ok(told[1] - told[0] >= 1450, `the two tellings were ${told[1] - told[0]} ms apart`)
  w.close()
}
// A whole folder moved in or out on the same drive: the system names the folder only, and nothing of the videos in it.
{
  const s = system()
  let said = 0
  const list = async (folder) => (await s.list(folder)).filter((file) => file.endsWith('.mkv'))
  const w = makeLibraryWatch({ onChange: () => said++, watch: s.watch, stat: s.stat, list, settleMs: 50, apartMs: 0 })
  w.set([A])
  const inside = path.join(A, 'Show.S01.1080p', 'Show - 01.mkv')
  s.sizes.set(inside, 1)
  s.event(A, 'rename', 'Show.S01.1080p')
  // Its video is still being written: not told of yet.
  for (let i = 0; i < 16; i++) { await sleep(25); s.sizes.set(inside, 10 + i) }
  assert.equal(said, 0, 'not while a video in it grows')
  await toldOf(() => said, 1)
  assert.equal(said, 1, 'a folder with a video came')
  s.sizes.clear()
  s.event(A, 'rename', 'Show.S01.1080p')
  await toldOf(() => said, 2)
  assert.equal(said, 2, 'a folder went')
  s.event(A, 'rename', 'Show - 02.mkv.part')
  s.event(A, 'rename', 'cover.jpg')
  await sleep(SOON)
  assert.equal(said, 2, 'a file that is no video went: no news')
  w.close()
}
// At most so many folders.
{
  const s = system()
  const w = makeLibraryWatch({ onChange: () => {}, watch: s.watch, stat: s.stat })
  assert.equal(w.set(Array.from({ length: MOST_WATCHED + 9 }, (_, i) => path.resolve(os.tmpdir(), 'shiro-watch-many-' + i))).length, MOST_WATCHED)
  w.close()
}
// Once with the system's real watch and real files: a video saved into a real folder is told of when its writing ended; a
// text file is not.
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-library-watch-'))
  let said = 0
  const w = makeLibraryWatch({ onChange: () => said++, settleMs: 150, apartMs: 0 })
  try {
    assert.deepEqual(w.set([root]), [path.resolve(root)])
    await sleep(200)
    fs.mkdirSync(path.join(root, 'Show'))
    fs.writeFileSync(path.join(root, 'Show', 'notes.txt'), 'x')
    await sleep(600)
    assert.equal(said, 0, 'a folder and a text file are no news')
    // Written in pieces over a second, as a copy is.
    const fd = fs.openSync(path.join(root, 'Show', 'Show - 03.mkv'), 'w')
    for (let i = 0; i < 10; i++) { fs.writeSync(fd, Buffer.alloc(64 * 1024, i)); await sleep(100); assert.equal(said, 0, 'not while it is written') }
    fs.closeSync(fd)
    for (let waited = 0; waited < 8000 && said === 0; waited += 50) await sleep(50)
    assert.equal(said, 1, 'the video saved into the folder was told of')
    // The whole folder moved out on the same drive, and back in.
    const away = root + '-away'
    try {
      await sleep(600)
      said = 0
      fs.renameSync(path.join(root, 'Show'), away)
      await toldOf(() => said, 1)
      assert.equal(said, 1, 'the folder moved out was told of')
      fs.renameSync(away, path.join(root, 'Show'))
      await toldOf(() => said, 2)
      assert.equal(said, 2, 'the folder moved in was told of')
    } finally { fs.rmSync(away, { recursive: true, force: true }) }
  } finally {
    w.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
}
console.log('libraryWatch selftest: ok')
