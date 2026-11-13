// The "Folder for Automatic Downloads", when it is another folder than the Download Location, is one of the Library's folders
// (found 2026-11-13 during a real automatic download: the Library read "0 B" beside a finished 391 MB episode, because its scan
// covered the Download Location, the app's own folder and the Library Folders, and not that one).
// The app's real scan (common/modules/library/scan.js), list (diskMap.js) and size (storage.js) run here; the disk, the settings
// and AniList are stood in for. A file saved there is listed and counted, and stays listed with no download of it in the app.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/library-automatic-folder-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const watchdog = setTimeout(() => { console.error('library-automatic-folder-selftest: the test hung'); process.exit(3) }, 60_000)
const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  '/common/modules/cache.js': stub('const kept = globalThis.__kept; export const caches = { HISTORY: "history", GENERAL: "general" }; export const cache = { getEntry: (_, key) => kept[key], setEntry: (_, key, value) => { kept[key] = value }, getMedia: () => ({ status: "FINISHED" }) }; export const mediaCache = { value: {} }'),
  '/common/modules/torrent.js': stub('const l = globalThis.__lists; export const loadedTorrent = l.loaded, completedTorrents = l.completed, seedingTorrents = l.seeding, stagingTorrents = l.staging; export const stagedTargetMemory = { recall: () => null }'),
  // The disk answers only for the folders it is asked about, as the main process does.
  '/common/modules/bridge.js': stub('const under = (p, root) => p.replace(/\\\\/g, "/").toLowerCase().startsWith(String(root).replace(/\\\\/g, "/").toLowerCase().replace(/\\/+$/, "") + "/"); export const COMMON = { listVideoFiles: async (roots) => { globalThis.__asked.push([...roots]); return { files: globalThis.__disk.filter((f) => roots.some((r) => under(f.path, r))), errors: [] } }, defaultDownloadFolder: async () => null }'),
  '/common/modules/settings.js': stub('export const settings = globalThis.__settings'),
  '/common/modules/support.js': stub('export const SUPPORTS = { isAndroid: false }'),
  '/common/modules/networking.js': stub('export const status = { value: "online" }'),
  '/common/modules/providers/anilist/anilist.js': stub('export const anilistClient = { rateLimitPromise: null }'),
  '/common/modules/anime/animeresolver.js': stub('export default { lookupsUnanswered: 0, resolveFileAnime: async (name) => [globalThis.__names[name] || { failed: true }] }')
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
const inLocation = `D:\\Anime\\${name(5)}`
const inAutomatic = `E:\\Automatic\\${name(6)}`
globalThis.__kept = {}
globalThis.__asked = []
// No download of either file is in the app: what is listed is listed by the scan alone.
globalThis.__lists = { loaded: { value: {} }, completed: { value: [] }, seeding: { value: [] }, staging: { value: [] } }
globalThis.__names = { [name(5)]: { media: { id: SHOW }, episode: 5 }, [name(6)]: { media: { id: SHOW }, episode: 6 } }
globalThis.__disk = [{ path: inLocation, mtime: 1000, size: 500 }, { path: inAutomatic, mtime: 1000, size: 391 }]
globalThis.__settings = { value: { torrentPathNew: 'D:/Anime', libraryFolders: [], seasonal: { downloadPath: '' } } }

const { scanLibraryFolders, getLibraryRoots } = await import('../common/modules/library/scan.js')
const { loadDiskMap, libraryDiskMap, libraryHasEpisode, filesByMedia } = await import('../common/modules/library/diskMap.js')
const { libraryBytes } = await import('../common/modules/library/storage.js')
const { buildLibraryCard } = await import('../common/modules/library/aggregate.js')

let passed = 0
async function ok (title, fn) {
  await fn()
  passed++
  console.log(`  ok ${title}`)
}
const cardsNow = () => [buildLibraryCard({ media: { id: SHOW }, diskFiles: filesByMedia().get(SHOW) || [] })]

try {
  loadDiskMap()
  await ok('no folder for automatic downloads set: the Library\'s folders are as before', async () => {
    assert.deepEqual(getLibraryRoots(), ['D:/Anime'])
    await scanLibraryFolders({ force: true })
    assert.equal(libraryHasEpisode(SHOW, 5), true)
    assert.equal(libraryHasEpisode(SHOW, 6), false, 'a file in a folder nobody named is not the Library\'s')
    assert.equal(libraryBytes(cardsNow()), 500)
  })

  await ok('it is set to another folder: that folder is scanned, its file is listed and counted', async () => {
    globalThis.__settings.value.seasonal.downloadPath = 'E:/Automatic'
    assert.deepEqual(getLibraryRoots(), ['D:/Anime', 'E:/Automatic'])
    await scanLibraryFolders({ force: true })
    assert.deepEqual(globalThis.__asked.at(-1), ['D:/Anime', 'E:/Automatic'])
    assert.equal(libraryHasEpisode(SHOW, 6), true)
    assert.equal(inAutomatic in libraryDiskMap.value, true)
    assert.equal(libraryBytes(cardsNow()), 891, 'both files, each once')
    assert.equal(cardsNow()[0].onDisk, 2)
  })

  await ok('with no download of it in the app the file stays listed (the scan alone lists it)', async () => {
    await scanLibraryFolders({ force: true })
    assert.equal(libraryHasEpisode(SHOW, 6), true)
  })

  await ok('set to the Download Location itself, or to spaces: no folder is added', async () => {
    globalThis.__settings.value.seasonal.downloadPath = 'D:/Anime'
    assert.deepEqual(getLibraryRoots(), ['D:/Anime'])
    globalThis.__settings.value.seasonal.downloadPath = '   '
    assert.deepEqual(getLibraryRoots(), ['D:/Anime'])
    globalThis.__settings.value.seasonal = undefined
    assert.deepEqual(getLibraryRoots(), ['D:/Anime'], 'settings with no seasonal part')
  })

  clearTimeout(watchdog)
  console.log(`library-automatic-folder selftest: ${passed} passed`)
  process.exit(0)
} catch (error) {
  console.error(error)
  process.exit(1)
}
