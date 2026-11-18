// A file that holds several catalogue episodes, in the Library (common/modules/anime/joinedFile.js). The Library's scan read
// every file's episode off its name: the file named 02 of a show released five episodes to a file (Saiki K., Onipan!) was
// listed as episode 2, so episode 2 counted as on this device and episodes 6 to 10, which the file holds, did not.
// Here the app's real scan (common/modules/library/scan.js) and real store of proofs run with the disk, the settings and
// AniList stood in for: a file the server proved is listed as what it was proved to be, and the Library counts every episode it holds.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/joined-files-library-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const watchdog = setTimeout(() => { console.error('joined-files-library-selftest: the test hung'); process.exit(3) }, 60_000)
const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  '/common/modules/cache.js': stub('const kept = globalThis.__kept; export const caches = { HISTORY: "history", GENERAL: "general" }; export const cache = { getEntry: (_, key) => kept[key], setEntry: (_, key, value) => { kept[key] = value }, getMedia: () => ({ status: "FINISHED" }) }; export const mediaCache = { value: {} }'),
  '/common/modules/torrent.js': stub('const l = globalThis.__lists; export const loadedTorrent = l.loaded, completedTorrents = l.completed, seedingTorrents = l.seeding, stagingTorrents = l.staging; export const stagedTargetMemory = { recall: () => null }'),
  '/common/modules/bridge.js': stub('export const COMMON = { listVideoFiles: async () => ({ files: globalThis.__disk, errors: [] }), defaultDownloadFolder: async () => null }'),
  '/common/modules/settings.js': stub('export const settings = { value: { torrentPathNew: "D:/Anime", libraryFolders: [] } }'),
  '/common/modules/support.js': stub('export const SUPPORTS = { isAndroid: false }'),
  '/common/modules/networking.js': stub('export const status = { value: "online" }'),
  '/common/modules/providers/anilist/anilist.js': stub('export const anilistClient = { rateLimitPromise: null }'),
  '/common/modules/anime/animeresolver.js': stub('export default { lookupsUnanswered: 0, resolveFileAnime: async (name) => { globalThis.__lookups.push(name); return [globalThis.__names[name] || { failed: true }] } }')
}
register(stub(`
const stubs = ${JSON.stringify(stubs)}
export async function resolve (specifier, context, next) {
  if (specifier.startsWith('@/') && stubs['/common/' + specifier.slice(2)]) return { shortCircuit: true, url: stubs['/common/' + specifier.slice(2)] }
  const resolved = await next(specifier, context)
  for (const [suffix, url] of Object.entries(stubs)) if (resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
  return resolved
}`))

const SAIKI = 21804
const PACK = 'a'.repeat(40)
const SINGLE = 'b'.repeat(40)
const FOLDER = '[Grp] Saiki Kusuo no Psi Nan'
const inPack = (n) => `${FOLDER}/[Grp] Saiki Kusuo no Psi Nan - ${String(n).padStart(2, '0')} [1080p].mkv`
const onDisk = (n) => `D:\\Anime\\${FOLDER}\\[Grp] Saiki Kusuo no Psi Nan - ${String(n).padStart(2, '0')} [1080p].mkv`
globalThis.__kept = {}
globalThis.__lists = { loaded: { value: {} }, completed: { value: [{ infoHash: PACK }, { infoHash: SINGLE }] }, seeding: { value: [] }, staging: { value: [] } }
globalThis.__lookups = []
// What the names read as: the Saiki files as the episode of their number, another show's file as its episode 5.
globalThis.__names = {
  '[Grp] Saiki Kusuo no Psi Nan - 02 [1080p].mkv': { media: { id: SAIKI }, episode: 2 },
  '[Grp] Saiki Kusuo no Psi Nan - 03 [1080p].mkv': { media: { id: SAIKI }, episode: 3 },
  '[Grp] Another Show - 05 [1080p].mkv': { media: { id: 99 }, episode: 5 },
  '[Grp] Third Show - 04 [1080p].mkv': { media: { id: 55 }, episode: 9 }
}
globalThis.__disk = [
  { path: onDisk(2), mtime: 1000, size: 500 },
  { path: onDisk(3), mtime: 1000, size: 500 },
  { path: 'D:\\Anime\\[Grp] Another Show - 05 [1080p].mkv', mtime: 1000, size: 300 },
  { path: 'D:\\Anime\\[Grp] Third Show - 04 [1080p].mkv', mtime: 1000, size: 300 }
]

const { replaceSeasonalFileMappings, provenFileAtPath } = await import('../common/modules/anime/animehash.js')
const { provenForPath, heldEpisodes, holdsEpisode } = await import('../common/modules/anime/joinedFile.js')
const { scanLibraryFolders } = await import('../common/modules/library/scan.js')
const { libraryDiskMap, loadDiskMap, libraryHasEpisode, filesByMedia, setShowByViewer } = await import('../common/modules/library/diskMap.js')
const { availableEpisodes, episodeHasDownload, hashEpisodesForMedia, torrentInfoByMedia, planRemoval, episodesGone, nextDownloadEpisode } = await import('../common/modules/library/actions.js')
const { uniqueEpisodeCount } = await import('../common/modules/library/episodeMath.js')
const { episodePaths } = await import('../common/modules/library/wrongShow.js')
const { mergeDiskEntries, episodeInMap, matchAutomaticallyAgain } = await import('../common/modules/library/diskMapVerify.js')

let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log('ok', name) }

// The proofs the app holds: Saiki's file 02 for episode 7 (the file holds 6 to 10), and a single-episode file of a third show,
// proved to be episode 4 where its name reads as 9.
replaceSeasonalFileMappings(PACK, [{ fileHash: 'saiki-02', filePath: inPack(2), targetMediaId: SAIKI, targetEpisode: 7, span: { first: 6, last: 10 } }])
replaceSeasonalFileMappings(SINGLE, [{ fileHash: 'third-04', filePath: '[Grp] Third Show - 04 [1080p].mkv', targetMediaId: 55, targetEpisode: 4 }])

await ok('which proof a file on disk is: by its path inside the download, on a folder boundary', () => {
  assert.deepEqual(provenFileAtPath(onDisk(2)), { mediaId: SAIKI, episode: 6, span: { first: 6, last: 10 } })
  assert.deepEqual(provenFileAtPath(onDisk(2).toUpperCase().replace('D:', 'E:\\Else')), { mediaId: SAIKI, episode: 6, span: { first: 6, last: 10 } }, 'another folder above, any case')
  assert.equal(provenFileAtPath(onDisk(3)), null, 'a file nothing is proved for')
  assert.equal(provenFileAtPath(`D:\\Anime\\x${FOLDER}\\[Grp] Saiki Kusuo no Psi Nan - 02 [1080p].mkv`), null, 'not on a folder boundary')
  assert.deepEqual(provenFileAtPath('D:\\Anime\\[Grp] Third Show - 04 [1080p].mkv'), { mediaId: 55, episode: 4, span: null })
  // A short bare name names no particular release; two proofs that disagree about one path name nothing.
  const short = [{ files: [{ seasonalRuntimeVerified: true, seasonalFilePath: '01.mkv', mediaId: 1, episode: 1 }] }]
  assert.equal(provenForPath(short, 'D:/Anime/Some Show/01.mkv'), null)
  const two = (b) => [{ files: [{ seasonalRuntimeVerified: true, seasonalFilePath: 'Pack/Show - 01 [1080p].mkv', mediaId: 1, episode: 1 }] }, { files: [{ seasonalRuntimeVerified: true, seasonalFilePath: 'Pack/Show - 01 [1080p].mkv', ...b }] }]
  assert.equal(provenForPath(two({ mediaId: 2, episode: 1 }), 'D:/Pack/Show - 01 [1080p].mkv'), null)
  assert.deepEqual(provenForPath(two({ mediaId: 1, episode: 1 }), 'D:/Pack/Show - 01 [1080p].mkv'), { mediaId: 1, episode: 1, span: null })
  assert.equal(provenForPath([{ files: [{ seasonalFilePath: 'Pack/Show - 01 [1080p].mkv', mediaId: 1, episode: 1 }] }], 'D:/Pack/Show - 01 [1080p].mkv'), null, 'a record that is not a proof')
  assert.equal(provenForPath(null, 'x'), null)
})

await ok('the scan lists a proved file as what it was proved to be, without a lookup, over what an earlier scan made of it', async () => {
  // An earlier scan had read the file named 02 as episode 2.
  globalThis.__kept.libraryDiskMap = { [onDisk(2)]: { mediaId: SAIKI, episode: 2, mtime: 1000, size: 500 } }
  loadDiskMap()
  assert.equal(libraryHasEpisode(SAIKI, 2), true, 'before: episode 2 counted as on this device')
  assert.equal(libraryHasEpisode(SAIKI, 7), false, 'and episode 7 did not')
  const result = await scanLibraryFolders()
  assert.equal(result.matched, 4)
  assert.deepEqual(globalThis.__lookups, ['[Grp] Saiki Kusuo no Psi Nan - 03 [1080p].mkv', '[Grp] Another Show - 05 [1080p].mkv'], 'only the two files nothing is proved for are looked up')
  const map = libraryDiskMap.value
  assert.deepEqual(map[onDisk(2)], { mediaId: SAIKI, episode: 6, mtime: 1000, size: 500, span: { first: 6, last: 10 } })
  assert.deepEqual(map['D:\\Anime\\[Grp] Third Show - 04 [1080p].mkv'], { mediaId: 55, episode: 4, mtime: 1000, size: 300 }, 'a proved single episode: the proof, not the 9 its name reads as')
  assert.deepEqual(map[onDisk(3)], { mediaId: SAIKI, episode: 3, mtime: 1000, size: 500 }, 'a file nothing is proved for: its name, as before')
  for (const episode of [6, 7, 8, 9, 10]) assert.equal(libraryHasEpisode(SAIKI, episode), true, `episode ${episode} is on this device`)
  assert.equal(libraryHasEpisode(SAIKI, 2), false, 'episode 2 is not: no file holds it')
  assert.equal(libraryHasEpisode(SAIKI, 11), false)
  // A second scan changes nothing and looks nothing up.
  const kept = JSON.stringify(libraryDiskMap.value)
  globalThis.__lookups.length = 0
  await scanLibraryFolders()
  assert.equal(JSON.stringify(libraryDiskMap.value), kept)
  assert.deepEqual(globalThis.__lookups, [])
})

await ok('the Library counts every episode the file holds', () => {
  const card = { media: { id: SAIKI }, watched: 5, aired: 12, files: filesByMedia().get(SAIKI) }
  assert.deepEqual([...availableEpisodes(card)].sort((a, b) => a - b), [3, 6, 7, 8, 9, 10])
  assert.equal(uniqueEpisodeCount(card.files), 6)
  assert.equal(episodeHasDownload(card, 8), true)
  assert.equal(episodeHasDownload(card, 2), false)
  assert.deepEqual(episodePaths(card, 9), [onDisk(2)])
  assert.deepEqual(episodePaths(card, 2), [])
  assert.equal(nextDownloadEpisode(card), 11, 'the next one to fetch is past the file, not episode 7')
  // The same from the downloads' records (a download not scanned yet).
  const item = { mediaId: SAIKI, files: globalThis.__kept.animeResolvedHash.find((entry) => entry.hash === PACK).files }
  assert.deepEqual(hashEpisodesForMedia(item, SAIKI), [6, 7, 8, 9, 10])
  assert.deepEqual(torrentInfoByMedia([{ hash: PACK, item }]).get(SAIKI), { episodes: [6, 7, 8, 9, 10], hashes: [PACK] })
  assert.deepEqual(heldEpisodes({ episode: 3 }), [3])
  assert.deepEqual(heldEpisodes({ episode: 0 }), [])
  assert.equal(holdsEpisode({ episode: 6, span: { first: 6, last: 10 } }, '8'), true)
})

await ok('deleting one episode of such a file asks about the others it holds, and all of them count as deleted', () => {
  const files = filesByMedia().get(SAIKI)
  const plan = planRemoval({ mediaId: SAIKI, episode: 9, files, torrents: [] })
  assert.deepEqual(plan.paths, [onDisk(2)])
  assert.deepEqual(plan.alsoEpisodes, [6, 7, 8, 10], 'the page asks about these first')
  assert.deepEqual(plan.torrentEpisodes, [])
  assert.deepEqual(episodesGone({ plan, files, deleted: [onDisk(2)], episode: 9 }), [6, 7, 8, 9, 10], 'none of the five is fetched back by itself')
  assert.deepEqual(episodesGone({ plan, files, deleted: [], episode: 9 }), [], 'a file that could not be deleted: nothing went')
  // A single-episode file is as before.
  const three = planRemoval({ mediaId: SAIKI, episode: 3, files, torrents: [] })
  assert.deepEqual([three.paths, three.alsoEpisodes], [[onDisk(3)], []])
  assert.deepEqual(episodesGone({ plan: three, files, deleted: [onDisk(3)], episode: 3 }), [3])
  // The whole show: every file, every episode.
  const all = planRemoval({ mediaId: SAIKI, files, torrents: [] })
  assert.deepEqual(episodesGone({ plan: all, files, deleted: all.paths }), [3, 6, 7, 8, 9, 10])
})

await ok('the list\'s own rules keep the span, and the viewer\'s word still wins', () => {
  const span = { first: 6, last: 10 }
  const base = { 'a.mkv': { mediaId: 1, episode: 6, mtime: 1, size: 1, span } }
  assert.equal(mergeDiskEntries(base, [{ path: 'a.mkv', mediaId: 1, episode: 6, mtime: 1, size: 1, span }]).changed, false, 'the same again changes nothing')
  assert.equal(mergeDiskEntries(base, [{ path: 'a.mkv', mediaId: 1, episode: 6, mtime: 1, size: 1 }]).changed, true, 'a span that is gone is a change')
  assert.equal(mergeDiskEntries({}, [{ path: 'a.mkv', mediaId: 1, episode: 2, mtime: 1, size: 1, span }]).next['a.mkv'].span, undefined, 'a span that leaves the entry\'s own episode out is not kept')
  assert.equal(episodeInMap(base, 1, 8), true)
  assert.equal(episodeInMap({ 'a.mkv': { ...base['a.mkv'], unsure: true } }, 1, 8), false, 'a guess does not count')
  assert.deepEqual(matchAutomaticallyAgain({ 'a.mkv': { ...base['a.mkv'], byViewer: true } }, ['a.mkv']).next['a.mkv'].span, span)
  // "Wrong show…": the viewer says the file is another show. The scan does not put the proof back over it.
  assert.deepEqual(setShowByViewer([onDisk(2)], { mediaId: 777 }), [onDisk(2)])
  assert.equal(libraryDiskMap.value[onDisk(2)].mediaId, 777)
  return scanLibraryFolders().then(() => {
    assert.equal(libraryDiskMap.value[onDisk(2)].mediaId, 777, 'the viewer\'s own match of the file stands')
    assert.equal(libraryDiskMap.value[onDisk(2)].byViewer, true)
  })
})

await ok('a file of several episodes saved by the built-in Usenet download is listed and counted as what it holds, not as its name reads (5.28)', async () => {
  const { recordDownloadedFile } = await import('../common/modules/library/diskMap.js')
  const ONIPAN = 4242
  const usenetFile = 'D:\\Anime\\[Grp] Onipan - 02 [1080p].mkv'
  // Its name reads as episode 2; nothing in the torrent engine's proofs knows it.
  globalThis.__names['[Grp] Onipan - 02 [1080p].mkv'] = { media: { id: ONIPAN }, episode: 2 }
  globalThis.__disk.push({ path: usenetFile, mtime: 2000, size: 900 })
  // The download for episode 7, whose proven file the server says holds episodes 6 to 10 (nzbDelivery.js `servedNzbSpan`).
  assert.equal(recordDownloadedFile({ path: usenetFile, mediaId: ONIPAN, episode: 7, size: 950, span: { first: 6, last: 10 }, proven: true }), true)
  assert.deepEqual(libraryDiskMap.value[usenetFile], { mediaId: ONIPAN, episode: 6, mtime: 0, size: 950, span: { first: 6, last: 10 }, proven: true }, 'filed under the first episode it holds')
  for (const episode of [6, 7, 8, 9, 10]) assert.equal(libraryHasEpisode(ONIPAN, episode), true, `episode ${episode} is on this device at once`)
  assert.equal(libraryHasEpisode(ONIPAN, 2), false)
  // The next scan reads the file by its name (episode 2): the proof stands, and the file's own size and time are taken.
  await scanLibraryFolders()
  assert.deepEqual(libraryDiskMap.value[usenetFile], { mediaId: ONIPAN, episode: 6, mtime: 2000, size: 900, span: { first: 6, last: 10 }, proven: true })
  assert.equal(libraryHasEpisode(ONIPAN, 2), false, 'still not episode 2 after the scan')
  const card = { media: { id: ONIPAN }, watched: 5, aired: 12, files: filesByMedia().get(ONIPAN) }
  assert.deepEqual([...availableEpisodes(card)].sort((a, b) => a - b), [6, 7, 8, 9, 10], 'the Library counts the five')
  assert.equal(uniqueEpisodeCount(card.files), 5)
  // A second scan changes nothing.
  const kept = JSON.stringify(libraryDiskMap.value)
  await scanLibraryFolders()
  assert.equal(JSON.stringify(libraryDiskMap.value), kept)
  // The file is replaced (another size): a new file, matched by its name again.
  globalThis.__disk[globalThis.__disk.length - 1] = { path: usenetFile, mtime: 3000, size: 700 }
  await scanLibraryFolders()
  assert.deepEqual(libraryDiskMap.value[usenetFile], { mediaId: ONIPAN, episode: 2, mtime: 3000, size: 700 }, 'a changed file is read by its name')
  // A download nothing was proved for keeps the old rule: the scan corrects it by the name.
  const plain = 'D:\\Anime\\[Grp] Another Show - 05 [1080p].mkv'
  recordDownloadedFile({ path: plain, mediaId: 99, episode: 6, size: 300 })
  assert.equal(libraryDiskMap.value[plain].proven, undefined)
  await scanLibraryFolders()
  assert.equal(libraryDiskMap.value[plain].episode, 5, 'not proven: the name wins, as before')
  // The viewer's word still wins over a proven file.
  const { next } = mergeDiskEntries({ 'u.mkv': { mediaId: 1, episode: 6, mtime: 5, size: 5, span: { first: 6, last: 10 }, proven: true } }, [{ path: 'u.mkv', mediaId: 9, episode: 1, mtime: 5, size: 5, byViewer: true }])
  assert.deepEqual(next['u.mkv'], { mediaId: 9, episode: 1, mtime: 5, size: 5, byViewer: true })
})

clearTimeout(watchdog)
console.log(`joined-files-library-selftest: ok (${passed} passed)`)
process.exit(0)
