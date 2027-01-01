// The Library's scan (common/modules/library/scan.js) stores a file that needed a look-up as soon as it is matched, and one look-up
// that fails is that file's alone (open work 5.39: a file showed as on the device only when the whole scan had ended, and one
// failed look-up ended the scan before what it had matched was stored). The real scan and list (diskMap.js) run; the disk, the
// settings and AniList are stood in for.
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/library-scan-stores-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const watchdog = setTimeout(() => { console.error('library-scan-stores-selftest: the test hung'); process.exit(3) }, 60_000)
const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  '/common/modules/cache.js': stub('const kept = globalThis.__kept; export const caches = { HISTORY: "history", GENERAL: "general" }; export const cache = { getEntry: (_, key) => kept[key], setEntry: (_, key, value) => { kept[key] = value }, getMedia: () => ({ status: "FINISHED" }), onBeforeFlush: (fn) => { (globalThis.__beforeFlush ||= []).push(fn) } }; export const mediaCache = { value: {} }'),
  '/common/modules/torrent.js': stub('const l = globalThis.__lists; export const loadedTorrent = l.loaded, completedTorrents = l.completed, seedingTorrents = l.seeding, stagingTorrents = l.staging; export const stagedTargetMemory = { recall: () => null }; export const untrack = async () => {}, dropDeletedPaths = () => {}'),
  // The disk answers only for the folders it is asked about, as the main process does.
  '/common/modules/bridge.js': stub('const under = (p, root) => p.replace(/\\\\/g, "/").toLowerCase().startsWith(String(root).replace(/\\\\/g, "/").toLowerCase().replace(/\\/+$/, "") + "/"); export const COMMON = { listVideoFiles: async (roots) => { globalThis.__asked.push([...roots]); return { files: globalThis.__disk.filter((f) => roots.some((r) => under(f.path, r))), errors: globalThis.__errors || [], skipped: globalThis.__skipped || [] } }, defaultDownloadFolder: async () => null }; export const REMOTE_HOST = { supported: true, runStorageCleanup: async (payload) => { globalThis.__cleanup = payload; return globalThis.__clean?.(payload) || { ok: true, deleted: [] } } }'),
  '/common/modules/navigation.js': stub('export const files = { value: [] }'),
  '/common/modules/anime/animeprogress.js': stub('export const getAllAnimeProgress = () => globalThis.__watched'),
  '/common/modules/settings.js': stub('export const settings = globalThis.__settings'),
  '/common/modules/support.js': stub('export const SUPPORTS = { isAndroid: false }'),
  '/common/modules/networking.js': stub('export const status = { value: "online" }'),
  '/common/modules/providers/anilist/anilist.js': stub('export const anilistClient = { rateLimitPromise: null }'),
  '/common/modules/anime/animeresolver.js': stub('export default { lookupsUnanswered: 0, resolveFileAnime: async (name) => { globalThis.__onLookup?.(name); await globalThis.__waits?.(name); if (globalThis.__throws?.includes(name)) throw new Error(\"AniList answered nothing usable\"); return [globalThis.__names[name] || { failed: true }] } }')
}
register(stub(`
const stubs = ${JSON.stringify(stubs)}
export async function resolve (specifier, context, next) {
  if (specifier.startsWith('@/') && stubs['/common/' + specifier.slice(2)]) return { shortCircuit: true, url: stubs['/common/' + specifier.slice(2)] }
  const resolved = await next(specifier, context)
  for (const [suffix, url] of Object.entries(stubs)) if (resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
  return resolved
}`))

const SHOW = 195516
const name = (n) => `[Grp] Some Show - ${String(n).padStart(2, '0')} [1080p].mkv`
const path = (n) => `D:\\Anime\\${name(n)}`
globalThis.__kept = {}
globalThis.__asked = []
globalThis.__lists = { loaded: { value: {} }, completed: { value: [] }, seeding: { value: [] }, staging: { value: [] } }
globalThis.__names = Object.fromEntries([1, 2, 3, 4].map((n) => [name(n), { media: { id: SHOW }, episode: n }]))
globalThis.__disk = [1, 2, 3, 4].map((n) => ({ path: path(n), mtime: 1000, size: 100 * n }))
globalThis.__settings = { value: { torrentPathNew: 'D:/Anime', libraryFolders: [], seasonal: { downloadPath: '' } } }

const { scanLibraryFolders } = await import('../common/modules/library/scan.js')
const { loadDiskMap, libraryHasEpisode, recordDownloadedFile, setShowByViewer, matchedByViewer } = await import('../common/modules/library/diskMap.js')

try {
  loadDiskMap()
  // A file named for two episodes (the resolver's "3 ~ 4") is on the device for both, and a second scan leaves it so.
  {
    const two = '[Grp] Two Show - 03-04 [1080p].mkv'
    const disk = globalThis.__disk
    globalThis.__names[two] = { media: { id: 7 }, episode: '3 ~ 4' }
    globalThis.__disk = [{ path: 'D:\\Anime\\' + two, mtime: 1, size: 1 }]
    await scanLibraryFolders({})
    await scanLibraryFolders({ force: true })
    assert.deepEqual([2, 3, 4, 5].map((n) => libraryHasEpisode(7, n)), [false, true, true, false])
    globalThis.__disk = disk
    await scanLibraryFolders({})
    assert.equal(libraryHasEpisode(7, 3), false)
    for (const key of Object.keys(globalThis.__kept)) delete globalThis.__kept[key]
    loadDiskMap()
    globalThis.__asked.length = 0
  }
  // While the scan looks up episode 3, episodes 1 and 2 (matched before it) are already on the device.
  const seenAtThree = []
  globalThis.__onLookup = (looked) => { if (looked === name(3)) seenAtThree.push(libraryHasEpisode(SHOW, 1), libraryHasEpisode(SHOW, 2)) }
  // Episode 2's look-up fails outright (an error, not an answer).
  globalThis.__throws = [name(2)]
  const result = await scanLibraryFolders({ force: true })
  assert.deepEqual(seenAtThree, [true, false], 'episode 1 was on the device before the scan ended; episode 2 failed and is not')
  assert.equal(libraryHasEpisode(SHOW, 1), true)
  assert.equal(libraryHasEpisode(SHOW, 2), false, 'the file whose look-up failed is not listed')
  assert.equal(libraryHasEpisode(SHOW, 3), true, 'the scan went on past the failed look-up')
  assert.equal(libraryHasEpisode(SHOW, 4), true)
  assert.equal(result.matched, 3)
  assert.equal(result.noAnswer, 1, 'counted as looked up with no answer')
  console.log('  ok a matched file is stored at once, and a failed look-up skips that file only')

  // Many files found one after another are stored together, and the app closing between two times loses none of them.
  {
    const { __kept: kept, __disk: disk, __names: names } = globalThis
    const many = Array.from({ length: 400 }, (_, i) => `[Grp] Long Show - ${i + 1} [1080p].mkv`)
    for (const [i, one] of many.entries()) names[one] = { media: { id: 55 }, episode: i + 1 }
    globalThis.__disk = [...disk, ...many.map((one) => ({ path: 'D:\\Anime\\' + one, mtime: 1, size: 1 }))]
    let writes = 0
    let last = kept.libraryDiskMap
    Object.defineProperty(kept, 'libraryDiskMap', { configurable: true, enumerable: true, get: () => last, set: (next) => { writes++; last = next } })
    let onClosing = null
    globalThis.__onLookup = (looked) => {
      if (looked !== many[200]) return
      for (const fn of globalThis.__beforeFlush || []) fn()
      onClosing = [many[0], many[199]].map((one) => !!last['D:\\Anime\\' + one])
    }
    await scanLibraryFolders()
    globalThis.__onLookup = null
    assert.deepEqual(onClosing, [true, true], 'all that was found is stored when the app closes')
    assert.equal(libraryHasEpisode(55, 400), true)
    assert.ok(writes < 50, `the list was stored ${writes} times for 400 files`)
    // A look-up that takes long does not hold back what was found before it.
    const slow = ['a', 'b', 'c'].map((x, i) => { const one = `[Grp] Slow ${x} - 1.mkv`; names[one] = { media: { id: 60 + i }, episode: 1 }; return one })
    globalThis.__disk.push(...slow.map((one) => ({ path: 'D:\\Anime\\' + one, mtime: 1, size: 1 })))
    let wasThere = null
    globalThis.__waits = async (looked) => { if (looked === slow[2]) { await new Promise((resolve) => setTimeout(resolve, 700)); wasThere = libraryHasEpisode(61, 1) } }
    await scanLibraryFolders()
    globalThis.__waits = null
    assert.equal(wasThere, true)
    globalThis.__disk = disk
    await scanLibraryFolders()
    console.log('  ok files found one after another are stored together, soon, and none is lost')
  }

  // Nothing final was stored for it: the next scan looks it up again, and lists it once it answers.
  globalThis.__throws = []
  globalThis.__onLookup = null
  await scanLibraryFolders()
  assert.equal(libraryHasEpisode(SHOW, 2), true)
  console.log('  ok the file whose look-up failed is looked up again by the next scan')

  // A download that finishes while the scan runs is recorded with what it was proved to hold; the folder was read before it was there.
  const late = 'D:\\Anime\\[Grp] Some Show - 05 [1080p].mkv'
  globalThis.__disk.push({ path: path(9), mtime: 1, size: 1 })
  globalThis.__onLookup = () => { recordDownloadedFile({ path: late, mediaId: SHOW, episode: 21, size: 7, span: { first: 21, last: 25 }, proven: true }) }
  await scanLibraryFolders()
  globalThis.__onLookup = null
  assert.equal(libraryHasEpisode(SHOW, 23), true, 'still on the device after that scan')
  globalThis.__disk.push({ path: late, mtime: 5, size: 7 })
  await scanLibraryFolders()
  assert.equal(libraryHasEpisode(SHOW, 23), true, 'and what it holds stays known')
  // A file that was there before and is gone from the folder still goes.
  globalThis.__disk = globalThis.__disk.filter((f) => f.path !== path(4))
  await scanLibraryFolders()
  assert.equal(libraryHasEpisode(SHOW, 4), false)
  console.log('  ok a file saved while the scan runs is not taken for one that is gone')

  // The viewer placed a file under another show; its download is then checked again, so for a while it counts as unfinished.
  const PLACED = 777
  setShowByViewer([path(1)], { mediaId: PLACED })
  globalThis.__lists.staging.value = [{ incompletePaths: [path(1).toLowerCase()] }]
  await scanLibraryFolders()
  assert.equal(libraryHasEpisode(PLACED, 1), false, 'an unfinished file is no episode on disk')
  await scanLibraryFolders()
  loadDiskMap() // as after a restart
  globalThis.__lists.staging.value = []
  await scanLibraryFolders()
  assert.equal(libraryHasEpisode(PLACED, 1), true, 'whole again, it is where the viewer put it')
  assert.equal(matchedByViewer(path(1)), true)
  assert.equal(libraryHasEpisode(SHOW, 1), false)
  // Unfinished and then really gone: forgotten, so a later file of that name is matched by itself.
  const first = globalThis.__disk.find((f) => f.path === path(1))
  globalThis.__lists.staging.value = [{ incompletePaths: [path(1)] }]
  await scanLibraryFolders()
  globalThis.__disk = globalThis.__disk.filter((f) => f !== first)
  await scanLibraryFolders()
  globalThis.__lists.staging.value = []
  globalThis.__disk.push(first)
  await scanLibraryFolders()
  assert.equal(libraryHasEpisode(PLACED, 1), false)
  assert.equal(libraryHasEpisode(SHOW, 1), true)
  console.log('  ok an unfinished file is hidden, and what the viewer said of it stays until the file is gone')

  // A folder that was not looked at is not an empty folder.
  const disk = globalThis.__disk
  globalThis.__disk = []
  globalThis.__errors = [{ root: 'D:\\Anime', message: 'not looked at' }]
  await scanLibraryFolders()
  assert.equal(libraryHasEpisode(SHOW, 1), true)
  globalThis.__disk = disk
  globalThis.__errors = []
  console.log('  ok the files of a folder that was not looked at stay listed')

  // One closed folder, or a link that is not followed, says nothing of the rest of the drive; what lies there is not forgotten.
  const put = (folder, episode) => { const file = `D:\\Anime\\${folder}\\Show - 0${episode}.mkv`; recordDownloadedFile({ path: file, mediaId: 31, episode, proven: true }); return file }
  put('Closed', 1)
  const moved = put('Moved', 2)
  put('Deleted', 3)
  setShowByViewer([moved], { mediaId: 32 })
  globalThis.__errors = [{ root: 'D:\\Anime\\Closed', message: 'EPERM' }]
  globalThis.__skipped = ['D:\\Anime\\Moved']
  await scanLibraryFolders()
  assert.deepEqual([libraryHasEpisode(31, 1), libraryHasEpisode(32, 2), libraryHasEpisode(31, 3)], [true, true, false])
  globalThis.__errors = []
  globalThis.__skipped = []
  await scanLibraryFolders()
  assert.deepEqual([libraryHasEpisode(31, 1), libraryHasEpisode(32, 2)], [false, false])
  console.log('  ok a closed folder and a link keep what lies there, and nothing else')
} finally {
  clearTimeout(watchdog)
}

// Storage cleanup: a watched episode's file goes, one only guessed to be that episode stays.
const { libraryDiskMap } = await import('../common/modules/library/diskMap.js')
const { runSmartStorageCleanup, nothingToCleanUpLine } = await import('../common/modules/storageCleanup.js')
const { planStorageCleanup } = await import('../electron/src/main/storageCleanup.js')
const old = Date.now() - 60 * 86_400_000
libraryDiskMap.value = { 'D:\\Anime\\sure.mkv': { mediaId: SHOW, episode: 3, mtime: old, size: 1 }, 'D:\\Anime\\guess.mkv': { mediaId: SHOW, episode: 3, mtime: old, size: 1, unsure: true } }
globalThis.__watched = [{ mediaId: SHOW, episode: 3, currentTime: 95, safeduration: 100, updatedAt: old + 86_400_000 }]
globalThis.__settings.value = { ...globalThis.__settings.value, storageDeleteWatchedDays: 30 }
await runSmartStorageCleanup()
assert.deepEqual(planStorageCleanup(globalThis.__cleanup).plan.map((file) => file.path), ['D:\\Anime\\sure.mkv'])
console.log('  ok storage cleanup never deletes a file that was only guessed to be a watched episode')
// An episode the viewer starts while the cleanup looks through the library is not deleted under them: each file is asked about right before.
{
  const { executeStorageCleanup } = await import('../electron/src/main/storageCleanup.js')
  const { files } = await import('../common/modules/navigation.js')
  const { mkdtempSync, writeFileSync, utimesSync, existsSync, rmSync, statSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const folder = mkdtempSync(join(tmpdir(), 'shiro-cleanup-'))
  try {
    const [one, two, three] = [1, 2, 3].map((n) => join(folder, `${n}.mkv`))
    const at = new Date(Date.now() - 60 * 86_400_000)
    for (const path of [one, two, three]) { writeFileSync(path, 'x'); utimesSync(path, at, at) }
    libraryDiskMap.value = Object.fromEntries([one, two, three].map((path, i) => [path, { mediaId: SHOW, episode: i + 1, mtime: statSync(path).mtimeMs, size: 1 }]))
    globalThis.__watched = [1, 2, 3].map((episode) => ({ mediaId: SHOW, episode, currentTime: 95, safeduration: 100, updatedAt: at.getTime() + 86_400_000 }))
    files.value = []
    globalThis.__clean = async (payload) => {
      // (The files were just made here: for the check of when they came to this disk they are as old as their date.)
      const statFile = async (path) => { const { size, mtimeMs } = statSync(path); return { size, mtimeMs, birthtimeMs: mtimeMs, ctimeMs: mtimeMs } }
      const res = await executeStorageCleanup({ ...payload, statFile, isAllowedPath: async (path) => ({ allowed: true, realPath: path }) })
      if (!payload.dryRun && payload.episodes.some(({ path }) => path === one)) files.value = [{ name: '2.mkv', path: two }] // the first is gone, and the viewer plays the second
      return res
    }
    const res = await runSmartStorageCleanup()
    assert.deepEqual([one, two, three].map((path) => existsSync(path)), [false, true, false])
    assert.deepEqual([res.deleted.map(({ path }) => path), res.failed, res.freedBytes, res.totalBytesAfter], [[one, three], 0, 2, 1])
    console.log('  ok an episode started while the cleanup runs is not deleted')
  } finally {
    globalThis.__clean = null
    rmSync(folder, { recursive: true, force: true })
  }
}
// A library over its limit with nothing watched in it is not "within the limits".
const GB = 1024 ** 3
const sizeText = (bytes) => `${bytes / GB} GB`
assert.match(nothingToCleanUpLine({ totalBytesBefore: 200 * GB }, 50, sizeText), /200 GB, over your limit of 50 GB/)
assert.match(nothingToCleanUpLine({ totalBytesBefore: 40 * GB }, 50, sizeText), /within/)
assert.match(nothingToCleanUpLine({ totalBytesBefore: 200 * GB }, 0, sizeText), /within/)
console.log('  ok a library over its limit is never told to be within it')
console.log('library-scan-stores-selftest: ok')
