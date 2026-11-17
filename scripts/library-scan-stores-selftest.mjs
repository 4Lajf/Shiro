// The Library's scan (common/modules/library/scan.js) stores a file that needed a look-up as soon as it is matched, and one look-up
// that fails is that file's alone (open work 5.39: a file showed as on the device only when the whole scan had ended, and one
// failed look-up ended the scan before what it had matched was stored). The real scan and list (diskMap.js) run; the disk, the
// settings and AniList are stood in for.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/library-scan-stores-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const watchdog = setTimeout(() => { console.error('library-scan-stores-selftest: the test hung'); process.exit(3) }, 60_000)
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
  '/common/modules/anime/animeresolver.js': stub('export default { lookupsUnanswered: 0, resolveFileAnime: async (name) => { globalThis.__onLookup?.(name); if (globalThis.__throws?.includes(name)) throw new Error(\"AniList answered nothing usable\"); return [globalThis.__names[name] || { failed: true }] } }')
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
const { loadDiskMap, libraryHasEpisode } = await import('../common/modules/library/diskMap.js')

try {
  loadDiskMap()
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

  // Nothing final was stored for it: the next scan looks it up again, and lists it once it answers.
  globalThis.__throws = []
  globalThis.__onLookup = null
  await scanLibraryFolders()
  assert.equal(libraryHasEpisode(SHOW, 2), true)
  console.log('  ok the file whose look-up failed is looked up again by the next scan')
} finally {
  clearTimeout(watchdog)
}
console.log('library-scan-stores-selftest: ok')
