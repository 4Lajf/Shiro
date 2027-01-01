// A file that holds several catalogue episodes, in the Library (common/modules/anime/joinedFile.js). The Library's scan read
// every file's episode off its name: the file named 02 of a show released five episodes to a file (Saiki K., Onipan!) was
// listed as episode 2, so episode 2 counted as on this device and episodes 6 to 10, which the file holds, did not.
// Here the app's real scan (common/modules/library/scan.js) and real store of proofs run with the disk, the settings and
// AniList stood in for: a file the server proved is listed as what it was proved to be, and the Library counts every episode it holds.
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/joined-files-library-selftest.mjs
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
  assert.deepEqual([{ episode: 0 }, { episode: null }, { episode: '' }, {}].map(heldEpisodes), [[0], [], [], []], 'episode 0 is one, no number is none')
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

await ok('an episode 0 saved by the built-in Usenet download is listed, stays listed after a scan, and is not fetched back once deleted', async () => {
  const { recordDownloadedFile } = await import('../common/modules/library/diskMap.js')
  const SHOW = 4343
  const file = 'D:\\Anime\\[Grp] Prologue Show - 00 [1080p].mkv'
  assert.equal(recordDownloadedFile({ path: file, mediaId: SHOW, episode: null, size: 5 }), false, 'no number is no episode')
  assert.equal(recordDownloadedFile({ path: file, mediaId: SHOW, episode: 0, size: 5 }), true)
  assert.equal(libraryHasEpisode(SHOW, 0), true)
  globalThis.__names['[Grp] Prologue Show - 00 [1080p].mkv'] = { media: { id: SHOW }, episode: 0 }
  globalThis.__disk.push({ path: file, mtime: 2000, size: 900 })
  await scanLibraryFolders()
  assert.deepEqual(libraryDiskMap.value[file], { mediaId: SHOW, episode: 0, mtime: 2000, size: 900 }, 'the scan knows it too')
  const files = filesByMedia().get(SHOW)
  assert.equal(episodeHasDownload({ files }, 0), true)
  const plan = planRemoval({ mediaId: SHOW, episode: 0, files, torrents: [] })
  assert.deepEqual([plan.paths, episodesGone({ plan, files, deleted: [file], episode: 0 })], [[file], [0]])
})

// What the folder says where the name is silent, and what the viewer sets in the player. The look-up of names is stood in.
const series = (id, episodes, edges = []) => ({ id, format: 'TV', episodes, title: { userPreferred: `Show ${id}` }, relations: { edges } })
const prequelOf = (id) => [{ relationType: 'PREQUEL', node: { id, format: 'TV' } }]
const readAs = (name, media, episode, title, anime_season) => { globalThis.__names[name] = { media, episode, parseObject: { file_name: name, anime_title: title, episode_number: String(episode), ...(anime_season ? { anime_season } : {}) } } }
const inFolders = (root, title, folders) => Object.entries(folders).flatMap(([folder, [from, to]]) => Array.from({ length: to - from + 1 }, (_, i) => `D:\\Anime\\${root}\\${folder}\\${title} - ${String(from + i).padStart(2, '0')}.mkv`))
const scanned = async (paths, opts) => {
  globalThis.__disk = paths.map((path) => ({ path, mtime: 1000, size: 300 }))
  await scanLibraryFolders(opts)
  return (path) => { const entry = libraryDiskMap.value[path]; return entry && `${entry.mediaId}:${entry.episode}` }
}
const first = series(501, 12)
const second = series(502, 12, prequelOf(501))
const whole = series(503, 24)
for (let n = 1; n <= 12; n++) {
  const two = String(n).padStart(2, '0')
  readAs(`Fox Tale - ${two}.mkv`, first, n, 'Fox Tale')
  readAs(`Fox Tale S02 - ${two}.mkv`, second, n, 'Fox Tale S2', '2')
  readAs(`Long Tale - ${two}.mkv`, whole, n, 'Long Tale')
  readAs(`Count Tale - ${two}.mkv`, whole, n, 'Count Tale')
  readAs(`Count Tale - ${n + 12}.mkv`, whole, n + 12, 'Count Tale')
}

await ok('a season folder says the season where the file name does not, and never changes numbers that go on', async () => {
  const of = await scanned([
    ...inFolders('Fox Tale', 'Fox Tale', { 'Season 01': [1, 12], 'Season 02': [1, 12] }),
    ...inFolders('Long Tale', 'Long Tale', { 'Season 1': [1, 12], 'Season 2': [1, 12] }),
    ...inFolders('Count Tale', 'Count Tale', { 'Season 1': [1, 12], 'Season 2': [13, 24] })
  ])
  assert.equal(of('D:\\Anime\\Fox Tale\\Season 01\\Fox Tale - 05.mkv'), '501:5')
  assert.equal(of('D:\\Anime\\Fox Tale\\Season 02\\Fox Tale - 05.mkv'), '502:5')
  assert.equal(of('D:\\Anime\\Long Tale\\Season 2\\Long Tale - 05.mkv'), '503:17', 'one entry of 24 in two folders')
  assert.equal(of('D:\\Anime\\Count Tale\\Season 2\\Count Tale - 13.mkv'), '503:13', 'numbers that go on over the folders')
})

// Shows of several seasons, each name read as the resolver reads it: without a season it counts on through them, with one it starts there.
const franchise = (title, id, lengths) => {
  const shows = lengths.map((episodes, i) => series(id + i, episodes, i ? prequelOf(id + i - 1) : []))
  const from = (index, n) => { while (index < lengths.length - 1 && n > lengths[index]) n -= lengths[index++]; return [shows[index], n] }
  const total = lengths.reduce((a, b) => a + b, 0)
  const read = (name, [show, episode], n, ...rest) => { readAs(name, show, episode, ...rest); globalThis.__names[name].parseObject.episode_number = n }
  for (let n = 1; n <= total; n++) {
    const two = String(n).padStart(2, '0')
    read(`${title} - ${two}.mkv`, from(0, n), two, title)
    for (let season = 2; season <= lengths.length; season++) read(`${title} S0${season} - ${two}.mkv`, from(season - 1, n), two, `${title} S${season}`, String(season))
  }
}
await ok('a later season with more episodes than the ones before keeps its own numbers, and numbers that count on stay counted on', async () => {
  const check = async (title, id, lengths, folders, expected) => {
    franchise(title, id, lengths)
    const paths = inFolders(title, title, folders)
    const of = await scanned(paths)
    assert.deepEqual(paths.map(of), expected.flatMap(([show, from, to]) => Array.from({ length: to - from + 1 }, (_, i) => `${show}:${from + i}`)), title)
  }
  await check('Mob Tale', 600, [12, 13], { 'Season 01': [1, 12], 'Season 02': [1, 13] }, [[600, 1, 12], [601, 1, 13]])
  await check('Idol Tale', 610, [11, 13, 11], { 'Season 1': [1, 11], 'Season 2': [1, 13], 'Season 3': [1, 11] }, [[610, 1, 11], [611, 1, 13], [612, 1, 11]])
  await check('Hero Tale', 620, [13, 25, 25, 24], { S1: [1, 13], S2: [1, 25], S3: [1, 25], S4: [1, 24] }, [[620, 1, 13], [621, 1, 25], [622, 1, 25], [623, 1, 24]])
  await check('Lone Tale', 630, [12, 24], { 'Lone Tale S2 (BD)': [1, 24] }, [[631, 1, 24]])
  // Numbers counted on from the season before, that one there or not, and also where it has fewer than twelve.
  await check('On Tale', 640, [11, 13, 11], { 'Season 1': [1, 11], 'Season 2': [12, 24], 'Season 3': [25, 35] }, [[640, 1, 11], [641, 1, 13], [642, 1, 11]])
  await check('Kept Tale', 650, [11, 13], { 'Season 2': [12, 24] }, [[651, 1, 13]])
  // One more file in the first season's folder than it has episodes makes the counted ones of the next no own numbers.
  await check('Recap Tale', 660, [12, 12], { 'Season 1': [1, 13], 'Season 2': [13, 24] }, [[660, 1, 12], [661, 1, 1], [661, 1, 12]])
  // A season AniList splits in two: the third entry is the second half of the folder "Season 2".
  // The second half alone of a third season: numbered from before the end of the second, so by itself.
  franchise('Half Tale', 680, [13, 25, 25])
  const half = inFolders('Half Tale', 'Half Tale', { 'Season 1': [1, 13], 'Season 2': [1, 25], 'Season 3': [14, 25] })
  const inHalf = await scanned(half)
  assert.deepEqual(half.slice(-12).map(inHalf), Array.from({ length: 12 }, (_, i) => `682:${14 + i}`))
  await check('Split Tale', 670, [12, 12, 12], { 'Season 1': [1, 12], 'Season 2': [1, 24] }, [[670, 1, 12], [671, 1, 12], [672, 1, 12]])
})

await ok('a special is not listed as an episode of its show, and a Rescan takes an old one off; the viewer\'s own word stays', async () => {
  const special = 'D:\\Anime\\Fox Tale\\Specials\\Fox Tale - S00E03.mkv'
  const mine = 'D:\\Anime\\Fox Tale\\Specials\\Fox Tale - S00E04.mkv'
  const later = 'D:\\Anime\\Fox Tale\\Season 02\\Fox Tale - 07.mkv'
  for (const n of [3, 4]) readAs(`Fox Tale - S00E0${n}.mkv`, first, n, 'Fox Tale', '00')
  libraryDiskMap.value = {
    [special]: { mediaId: 501, episode: 3, mtime: 1000, size: 300 },
    [mine]: { mediaId: 77, episode: 1, mtime: 1000, size: 300, byViewer: true },
    [later]: { mediaId: 501, episode: 7, mtime: 1000, size: 300 }
  }
  let of = await scanned([special, mine, later])
  assert.deepEqual([of(special), of(later)], ['501:3', '501:7'], 'a quiet scan leaves what is listed')
  // No answer: nothing is lost.
  const { default: resolver } = await import('@/modules/anime/animeresolver.js')
  const answer = resolver.resolveFileAnime
  resolver.resolveFileAnime = async (name) => { resolver.lookupsUnanswered++; return answer(name) }
  of = await scanned([special, mine, later], { force: true })
  resolver.resolveFileAnime = answer
  assert.deepEqual([of(special), of(mine), of(later)], ['501:3', '77:1', '501:7'])
  of = await scanned([special, mine, later], { force: true })
  assert.deepEqual([of(special), of(mine), of(later)], [undefined, '77:1', '502:7'])
})

await ok('"Wrong show…" on a file of two episodes keeps both', () => {
  const path = 'D:\\Anime\\Two - 03-04.mkv'
  libraryDiskMap.value = { [path]: { mediaId: 1, episode: 3, mtime: 1, size: 1, span: { first: 3, last: 4 } } }
  setShowByViewer([path], { mediaId: 2 })
  assert.deepEqual([3, 4].map((ep) => libraryHasEpisode(2, ep)), [true, true])
  setShowByViewer([path], { mediaId: 2, episode: 6, from: 4 })
  assert.deepEqual(libraryDiskMap.value[path].span, { first: 5, last: 6 }, 'asked about its episode 4, answered 6')
})

const { readFileSync } = await import('node:fs')
const { setHash, getId, provenFileHash } = await import('../common/modules/anime/animehash.js')
const { keepCorrection } = await import('../common/modules/library/playerCorrection.js')
const { episodeOf } = await import('../common/modals/manager/components/episodeBox.js')
// The File Manager's own "Change show", run with its window stood in.
const editor = readFileSync(new URL('../common/modals/manager/EditorModal.svelte', import.meta.url), 'utf8').match(/export (function fileEdit[\s\S]*?)\r?\n<\/script>/)[1]
let asks
const fileEdit = new Function('structuredClone', 'searchDefaults', 'episodeOf', 'keepCorrection', 'window', 'close', 'modal', 'writable', `${editor}; return fileEdit`)(
  structuredClone, {}, episodeOf, keepCorrection, { dispatchEvent () {} }, () => {}, { open: (_, search) => { asks = search } }, (value) => value)
const changeShow = (file, files, media) => { fileEdit(file, files, ''); asks.fileEdit(media) }

await ok('"Change show" takes along the files of the same wrong show only, and lasts for each of them', () => {
  const hash = 'c'.repeat(40)
  const pack = [501, 501, 502, 502].map((id, i) => ({ infoHash: hash, fileHash: `pack-${i}`, media: { media: { id }, episode: i % 2 + 1, parseObject: { file_name: `${i}` } } }))
  const shows = () => pack.map((file) => file.media.media.id)
  changeShow(pack[3], pack, { id: 77, title: {} })
  assert.deepEqual(shows(), [501, 501, 77, 77])
  // A second thought takes the same files along again, but not one the viewer set by itself.
  changeShow(pack[3], pack, { id: 78, title: {} })
  assert.deepEqual(shows(), [501, 501, 78, 78])
  const now = Date.now
  Date.now = () => now() + 30 * 86_400_000
  try {
    assert.deepEqual(pack.map((file) => getId(hash, { fileHash: file.fileHash })?.mediaId), [undefined, undefined, 78, 78])
    setHash(hash, { fileHash: 'pack-2', mediaId: 502, episode: 1, parseObject: {} })
    assert.equal(getId(hash, { fileHash: 'pack-2' }).mediaId, 78, 'its name is not read over it')
  } finally { Date.now = now }
  keepCorrection(pack[2])
  changeShow(pack[3], pack, { id: 79, title: {} })
  assert.deepEqual(shows(), [501, 501, 78, 79])
})

await ok('"Change show" works on a file the server proved, which has no reading of its name', () => {
  const hash = 'e'.repeat(40)
  replaceSeasonalFileMappings(hash, [{ fileHash: 'proved', filePath: 'Pack/Proved - 03.mkv', targetMediaId: 41, targetEpisode: 3 }])
  const file = { infoHash: hash, fileHash: 'proved', name: 'Proved - 03.mkv', media: { ...getId(hash, { fileHash: 'proved' }), media: { id: 41 } } }
  changeShow(file, [file], { id: 42, title: { userPreferred: 'B' } })
  const { mediaId, episode, locked, parseObject } = getId(hash, { fileHash: 'proved' })
  assert.deepEqual({ mediaId, episode, locked, parseObject }, { mediaId: 42, episode: 3, locked: true, parseObject: { file_name: 'Proved - 03.mkv', anime_title: 'B' } })
})

await ok('"Match automatically again" is remembered for the file until the viewer speaks of it again, whatever a scan makes of it', async () => {
  const { setShowAutomatically, givenBackAt } = await import('../common/modules/library/diskMap.js')
  const path = 'D:\\Anime\\Given - 01.mkv'
  libraryDiskMap.value = { [path]: { mediaId: 1, episode: 1, mtime: 1000, size: 300 } }
  assert.equal(givenBackAt(path), 0)
  setShowByViewer([path], { mediaId: 2 })
  setShowAutomatically([path])
  const at = givenBackAt('d:/anime/given - 01.mkv')
  assert.ok(at > 0)
  await scanned([])
  assert.equal(givenBackAt(path), at)
  // The download's own record of the older word goes, and only that file's.
  const { forgetFile } = await import('../common/modules/anime/animehash.js')
  const hash = 'f'.repeat(40)
  for (const fileHash of ['one', 'two']) setHash(hash, { fileHash, mediaId: 2, episode: 1, parseObject: {}, locked: true })
  forgetFile(hash, 'one')
  assert.deepEqual(['one', 'two'].map((fileHash) => getId(hash, { fileHash })?.mediaId), [undefined, 2])
  setHash(hash, { fileHash: 'one', mediaId: 9, episode: 4, parseObject: {} })
  assert.equal(getId(hash, { fileHash: 'one' }).mediaId, 9, 'its name is read again')
  // One that no scan has found is only forgotten.
  libraryDiskMap.value = { 'E:\\Else.mkv': { mediaId: 1, episode: 1, mtime: 0, size: 3, byViewer: true, unseen: true } }
  setShowAutomatically(['E:\\Else.mkv'])
  assert.deepEqual(libraryDiskMap.value, {})
})

await ok('a run of episodes the viewer typed is what the file holds', () => {
  const hash = 'd'.repeat(40)
  keepCorrection({ infoHash: hash, fileHash: 'typed', media: { media: { id: 9 }, episode: 2, episodeRange: { first: 6, last: 10 }, parseObject: {} } })
  assert.deepEqual(heldEpisodes(getId(hash, { fileHash: 'typed' })), [6, 7, 8, 9, 10])
  assert.equal(provenFileHash(hash, 9, 7), 'typed')
  assert.equal(provenFileHash(hash, 9, 2), null)
})

await ok('a file from the disk set right in the player is kept in the Library, also one no scan has seen', async () => {
  const known = 'D:\\Anime\\Plain - 03.mkv'
  const fresh = 'D:\\Anime\\Fresh - 01.mkv'
  libraryDiskMap.value = { [known]: { mediaId: 1, episode: 3, mtime: 1000, size: 300 } }
  const set = (path, id, episode) => keepCorrection({ localFile: true, path, size: 300, media: { media: { id }, episode, parseObject: {} } })
  set('d:/anime/Plain - 03.mkv', 1, 4)
  set(fresh, 5, 2)
  const { at, ...kept } = libraryDiskMap.value[known]
  assert.deepEqual(kept, { mediaId: 1, episode: 4, mtime: 1000, size: 300, byViewer: true })
  assert.ok(at > 0)
  assert.equal(libraryHasEpisode(5, 2), false, 'one no scan has found may be gone unnoticed: it holds no download back')
  assert.equal(filesByMedia().has(5), false)
  readAs('Fresh - 01.mkv', first, 1, 'Fresh')
  const of = await scanned([known, fresh])
  assert.deepEqual([of(known), of(fresh)], ['1:4', '5:2'], 'the scan that sees it first keeps the viewer\'s word')
  assert.equal(libraryDiskMap.value[fresh].mtime, 1000)
  assert.equal(libraryHasEpisode(5, 2), true, 'found by a scan it counts')
})

await ok('what the viewer says of a download\'s file is one word in its record and in the Library, wherever it was said', async () => {
  const { keepViewersWord } = await import('../common/modules/library/playerCorrection.js')
  const hash = '9'.repeat(40)
  const path = 'D:\\Anime\\Word\\Word - 03.mkv'
  const entry = { mediaId: 1, episode: 3, mtime: 1000, size: 300 }
  libraryDiskMap.value = { [path]: entry }
  // Each look at the clock is a moment later, as on a busy computer.
  const now = Date.now
  let ticks = now()
  Date.now = () => ++ticks
  try {
    const pack = ['Word - 03.mkv', 'Word - 04.mkv'].map((name) => ({ infoHash: hash, fileHash: name, name, size: 300, localPath: path.replace('Word - 03.mkv', name), media: { media: { id: 1 }, episode: 3, parseObject: {} } }))
    changeShow(pack[1], pack, { id: 5, title: {} })
    const record = getId(hash, { fileHash: 'Word - 03.mkv' })
    assert.deepEqual([libraryDiskMap.value[path].mediaId, record.alongside], [5, true])
    assert.equal(libraryDiskMap.value[path].at, record.updatedAt, 'neither is the newer one')
    // The Downloads list: the Library lists the file as that episode at once.
    keepViewersWord(hash, { fileHash: 'Word - 03.mkv', mediaId: 1, episode: 4, parseObject: {}, locked: true }, { path, size: 300 })
    assert.deepEqual([libraryHasEpisode(1, 4), libraryHasEpisode(1, 3), getId(hash, { fileHash: 'Word - 03.mkv' }).episode], [true, false, 4])
    // One still downloading is no episode on disk, and the scan that finds it whole keeps the word.
    assert.equal(libraryHasEpisode(5, 3), false)
    readAs('Word - 04.mkv', first, 4, 'Word')
    const of = await scanned([path, path.replace('03', '04')])
    assert.deepEqual([of(path), of(path.replace('03', '04'))], ['1:4', '5:3'])
    // The same answer once more in the Library is the newest word.
    const before = libraryDiskMap.value[path].at
    assert.deepEqual(setShowByViewer([path], { mediaId: 1, episode: 4 }), [path])
    assert.ok(libraryDiskMap.value[path].at > before)
  } finally { Date.now = now }
  // A download from before the engine said where its files are: by name and exact size in its folder, when one file is that.
  const { listedDownloadPath } = await import('../common/modules/library/diskMapVerify.js')
  const two = { 'D:\\Anime\\P\\S1\\01.mkv': { size: 5 }, 'D:\\Anime\\P\\S2\\01.mkv': { size: 6 }, 'D:\\Anime\\P\\S3\\01.mkv': { size: 6 }, 'E:\\01.mkv': { size: 5 } }
  const find = (size, name = '01.mkv', folder = 'd:/anime') => listedDownloadPath(two, { folder, name, size })
  assert.deepEqual([find(5), find(6), find(7), find(5, '1.mkv'), find(5, '01.mkv', '')], ['D:\\Anime\\P\\S1\\01.mkv', null, null, null, null])
})

await ok('a correction of a file that is still downloading stays until the file is there, or the download is removed', async () => {
  const { keepViewersWord } = await import('../common/modules/library/playerCorrection.js')
  const { verifyDiskMap } = await import('../common/modules/library/diskMap.js')
  const hash = 'C'.repeat(40)
  const path = 'D:\\Anime\\Later\\Later - 03.mkv'
  const gone = 'D:\\Anime\\Later\\Gone - 01.mkv'
  const scanAndLook = async (...there) => {
    const of = await scanned(there)
    await verifyDiskMap(async (one) => there.includes(one))
    return of(path)
  }
  const correct = () => keepViewersWord(hash, { fileHash: 'Later - 03.mkv', mediaId: 5, episode: 7, parseObject: {}, locked: true }, { path, size: 300 })
  for (const list of ['stagingTorrents', 'seedingTorrents', 'completedTorrents', 'loadedTorrent']) {
    libraryDiskMap.value = { [gone]: { mediaId: 1, episode: 1, mtime: 1000, size: 300 } }
    globalThis.__kept[list] = list === 'loadedTorrent' ? { infoHash: hash.toLowerCase() } : [hash.toLowerCase()]
    correct()
    await scanAndLook()
    await scanAndLook()
    assert.deepEqual(Object.keys(libraryDiskMap.value), [path], `${list}: a file that is only gone is forgotten`)
    assert.equal(libraryHasEpisode(5, 7), false, 'it is not on the disk yet')
    delete globalThis.__kept[list]
    await scanAndLook()
    assert.deepEqual(libraryDiskMap.value, {}, `${list}: removed, and nothing of it is left`)
  }
  globalThis.__kept.stagingTorrents = [hash.toLowerCase()]
  correct()
  await scanAndLook()
  readAs('Later - 03.mkv', first, 3, 'Later')
  assert.equal(await scanAndLook(path), '5:7')
  assert.deepEqual([libraryHasEpisode(5, 7), 'unseen' in libraryDiskMap.value[path], 'download' in libraryDiskMap.value[path]], [true, false, false])
  await scanAndLook()
  assert.deepEqual(libraryDiskMap.value, {}, 'a file that was there and is deleted is gone, whatever the lists say')
  delete globalThis.__kept.stagingTorrents
})

clearTimeout(watchdog)
console.log(`joined-files-library-selftest: ok (${passed} passed)`)
process.exit(0)
