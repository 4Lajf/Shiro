// "Wrong episode: get another download" (owner 2026-11-13: "An entry in the right-click menu (not a button on every row) that
// reports it and takes the next download."): what a mark does, with the app's real store of downloads' records
// (common/modules/anime/animehash.js), its real Library list and scan (common/modules/library/diskMap.js, scan.js) and the real
// marks (common/modules/library/wrongEpisode.js). The disk, the settings and AniList are stood in for.
//   - a marked download is no longer that episode's download (the lookup every play and every "is it here" uses), is left out of
//     the next pick, and its file leaves the Library's list and is not listed as that episode by a later scan;
//   - another episode's download, and the download's own stored record, are untouched;
//   - taking the mark off puts everything back.
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/wrong-episode-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const watchdog = setTimeout(() => { console.error('wrong-episode-selftest: the test hung'); process.exit(3) }, 60_000)
const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  'svelte-sonner': stub('export const toast = globalThis.__toast'),
  '/common/modules/navigation.js': stub('export const modal = { FILE_EDITOR: "editor", open: (_, search) => { globalThis.__search = search.value }, close: () => {} }'),
  '/common/modals/episode/EpisodePickerModal.svelte': stub('export const openEpisodePicker = (o) => { globalThis.__picker = o }'),
  '/common/modules/cache.js': stub('const kept = globalThis.__kept; export const caches = { HISTORY: "history", GENERAL: "general" }; export const cache = { getEntry: (_, key) => kept[key], setEntry: (_, key, value) => { kept[key] = value }, getMedia: () => ({ status: "FINISHED" }) }; export const mediaCache = { value: {} }'),
  '/common/modules/torrent.js': stub('const l = globalThis.__lists; export const loadedTorrent = l.loaded, completedTorrents = l.completed, seedingTorrents = l.seeding, stagingTorrents = l.staging; export const stagedTargetMemory = { recall: () => null }'),
  '/common/modules/bridge.js': stub('export const COMMON = { listVideoFiles: async () => ({ files: globalThis.__disk, errors: [] }), defaultDownloadFolder: async () => null }'),
  '/common/modules/settings.js': stub('export const settings = { value: { torrentPathNew: "D:/Anime", libraryFolders: [] } }'),
  '/common/modules/support.js': stub('export const SUPPORTS = { isAndroid: false }'),
  '/common/modules/networking.js': stub('export const status = { value: "online" }'),
  '/common/modules/providers/anilist/anilist.js': stub('export const anilistClient = { rateLimitPromise: null, title: () => "Show" }'),
  '/common/modules/anime/animeresolver.js': stub('export default { lookupsUnanswered: 0, resolveFileAnime: async (name) => [globalThis.__names[name] || { failed: true }] }')
}
register(stub(`
const stubs = ${JSON.stringify(stubs)}
export async function resolve (specifier, context, next) {
  if (stubs[specifier]) return { shortCircuit: true, url: stubs[specifier] }
  if (specifier.startsWith('@/') && stubs['/common/' + specifier.slice(2)]) return { shortCircuit: true, url: stubs['/common/' + specifier.slice(2)] }
  const resolved = await next(specifier, context)
  for (const [suffix, url] of Object.entries(stubs)) if (resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
  return resolved
}`))

const SHOW = 195516
const SIX = 'a'.repeat(40) // the download taken for episode 6
const FIVE = 'b'.repeat(40) // the download of episode 5
const name = (n) => `[Grp] Some Show - ${String(n).padStart(2, '0')} [1080p].mkv`
const onDisk = (n) => `D:\\Anime\\${name(n)}`
globalThis.__kept = {}
globalThis.__toast = { message: () => {} }
globalThis.__lists = { loaded: { value: {} }, completed: { value: [{ infoHash: SIX, name: name(6) }, { infoHash: FIVE, name: name(5) }] }, seeding: { value: [] }, staging: { value: [] } }
globalThis.__names = { [name(6)]: { media: { id: SHOW }, episode: 6 }, [name(5)]: { media: { id: SHOW }, episode: 5 } }
globalThis.__disk = [{ path: onDisk(6), mtime: 1000, size: 500 }, { path: onDisk(5), mtime: 1000, size: 500 }]

const { replaceSeasonalFileMappings, getHash, getId } = await import('../common/modules/anime/animehash.js')
const { scanLibraryFolders } = await import('../common/modules/library/scan.js')
const { loadDiskMap, libraryDiskMap, libraryHasEpisode, removeDiskPaths } = await import('../common/modules/library/diskMap.js')
const { torrentInfoByMedia, pathInsideDownload } = await import('../common/modules/library/actions.js')
const { markWrong, unmarkWrong, markedWrong, wrongHashesFor, wrongMarksOf, withoutWrong, wrongEpisodeChanged } = await import('../common/modules/library/wrongEpisode.js')
const core = await import('../common/modules/library/wrongEpisodeCore.js')
const picker = await import('../common/modules/seasonal/grab/wrongMarks.js')

let passed = 0
async function ok (title, fn) {
  await fn()
  passed++
  console.log(`  ok ${title}`)
}
// The lookups the app uses: the strict one (an automatic download's "is it already here"), and the Library's and a play's.
const strict = (episode) => getHash(SHOW, { episode, client: true, fileOnly: true, seasonalRuntimeVerifiedOnly: true }, false, true, true) ?? []
const plays = (episode) => getHash(SHOW, { episode, client: true, batchGuess: true }, false, true, true) ?? []
const card = () => torrentInfoByMedia([SIX, FIVE].map((hash) => ({ hash, item: withoutWrong(hash, getId(hash, {}, true)) }))).get(SHOW)

try {
  // The server's proof of each download's file, as the download engine reports it; then the Library's scan of the folder.
  replaceSeasonalFileMappings(SIX, [{ fileHash: 'six-file', filePath: name(6), targetMediaId: SHOW, targetEpisode: 6 }])
  replaceSeasonalFileMappings(FIVE, [{ fileHash: 'five-file', filePath: name(5), targetMediaId: SHOW, targetEpisode: 5 }])
  loadDiskMap()
  await scanLibraryFolders({ force: true })

  await ok('before: the download is episode 6 everywhere', async () => {
    assert.deepEqual(strict(6), [SIX])
    assert.deepEqual(plays(6), [SIX])
    assert.deepEqual(card().episodes, [5, 6])
    assert.equal(libraryHasEpisode(SHOW, 6), true)
    assert.deepEqual(wrongHashesFor(SHOW, 6), [])
  })

  const before = wrongEpisodeChanged.value || 0
  const listed = Object.entries(libraryDiskMap.value).filter(([path, entry]) => entry.mediaId === SHOW && entry.episode === 6 && pathInsideDownload(path, name(6))).map(([path]) => path)
  await ok('the entry is used: the download is marked, and its file leaves the Library\'s list', async () => {
    assert.deepEqual(listed, [onDisk(6)], 'the file the Library listed as episode 6 inside the download')
    markWrong({ mediaId: SHOW, episode: 6, hash: SIX, name: name(6), paths: listed })
    removeDiskPaths(listed)
    assert.equal(markedWrong(SIX, SHOW, 6), true)
    assert.equal(markedWrong(SIX.toUpperCase(), SHOW, 6), true, 'whatever the case of the letters')
    assert.equal((wrongEpisodeChanged.value || 0) > before, true, 'the screens are told')
  })

  await ok('it is no longer episode 6\'s download: not for a play, not for "is it already here", not on the Library\'s card', async () => {
    assert.deepEqual(strict(6), [])
    assert.deepEqual(plays(6), [])
    assert.deepEqual(card().episodes, [5])
    assert.equal(card().hashes.includes(SIX), true, 'the download is still the show\'s (it can be deleted with it)')
    assert.equal(libraryHasEpisode(SHOW, 6), false)
  })

  await ok('it is left out of the next pick for episode 6, and only for episode 6', async () => {
    assert.deepEqual(wrongHashesFor(SHOW, 6), [SIX])
    assert.deepEqual(picker.wrongHashesFor(SHOW, 6), [SIX], 'as the picker asks for it')
    assert.deepEqual(picker.wrongHashesFor(SHOW, 5), [])
    assert.deepEqual(wrongHashesFor(SHOW, 5), [])
    assert.deepEqual(wrongHashesFor(SHOW + 1, 6), [])
    assert.deepEqual(wrongMarksOf(SIX), [{ mediaId: SHOW, episode: 6 }])
    assert.deepEqual(wrongMarksOf(FIVE), [])
  })

  await ok('a later scan does not list the file as episode 6 again, though its name still reads so', async () => {
    await scanLibraryFolders({ force: true })
    assert.equal(libraryHasEpisode(SHOW, 6), false)
    assert.equal(onDisk(6) in libraryDiskMap.value, false)
  })

  await ok('episode 5 and its download are untouched, and the marked download\'s stored record is as it was', async () => {
    assert.deepEqual(strict(5), [FIVE])
    assert.equal(libraryHasEpisode(SHOW, 5), true)
    const stored = getId(SIX, {}, true)
    assert.equal(stored.files[0].episode, 6, 'the record itself is not changed: the mark lies over it')
    assert.equal(stored.files[0].mediaId, SHOW)
  })

  await ok('the way back: the mark comes off and everything counts again', async () => {
    const paths = unmarkWrong({ mediaId: SHOW, episode: 6, hash: SIX })
    assert.deepEqual(paths, [onDisk(6)])
    assert.deepEqual(strict(6), [SIX])
    assert.deepEqual(card().episodes, [5, 6])
    await scanLibraryFolders({ force: true })
    assert.equal(libraryHasEpisode(SHOW, 6), true)
    assert.deepEqual(wrongHashesFor(SHOW, 6), [])
  })

  await ok('the rules alone: marks are added and removed without changing what was given; a file of several episodes marked for one counts for none', async () => {
    const none = {}
    const one = core.addMark(none, { mediaId: 7, episode: 3, hash: 'ABC', name: 'x', paths: ['p'], at: 1 })
    assert.deepEqual(none, {})
    assert.deepEqual(one, { '7:3': { abc: { at: 1, name: 'x', paths: ['p'] } } })
    assert.deepEqual(core.addMark(one, { mediaId: 0, episode: 3, hash: 'abc' }), one, 'no show: not a mark')
    assert.deepEqual(core.addMark(one, { mediaId: 7, episode: 3, hash: '' }), one, 'no download: not a mark')
    const two = core.addMark(one, { mediaId: 7, episode: 4, hash: 'abc', at: 2 })
    assert.deepEqual(core.marksOf(two, 'abc'), [{ mediaId: 7, episode: 3 }, { mediaId: 7, episode: 4 }])
    assert.deepEqual(core.removeMark(two, { mediaId: 7, episode: 3, hash: 'ABC' }), { '7:4': { abc: { at: 2 } } })
    assert.deepEqual(core.removeMark(one, { mediaId: 7, episode: 3, hash: 'abc' }), {})
    const joined = { mediaId: 7, files: [{ fileHash: 'f', mediaId: 7, episode: 3, span: { first: 3, last: 4 } }, { fileHash: 'g', mediaId: 7, episode: 9 }] }
    const seen = core.withoutMarked(two, 'abc', joined)
    assert.equal('episode' in seen.files[0], false)
    assert.equal('span' in seen.files[0], false)
    assert.equal(seen.files[1].episode, 9, 'another file of the download keeps its episode')
    assert.equal(joined.files[0].episode, 3, 'what was given is not changed')
    assert.equal(core.withoutMarked(two, 'zzz', joined), joined, 'a download with no mark is given back as it is')
    assert.deepEqual(core.dropMarkedEntries(one, [{ path: 'p', mediaId: 7, episode: 3 }, { path: 'p', mediaId: 7, episode: 4 }, { path: 'q', mediaId: 7, episode: 3 }]), [{ path: 'p', mediaId: 7, episode: 4 }, { path: 'q', mediaId: 7, episode: 3 }])
  })

  await ok('a file of several episodes marked for one it is not filed under stays off the list at a later scan', async () => {
    replaceSeasonalFileMappings(SIX, [{ fileHash: 'six-file', filePath: name(6), targetMediaId: SHOW, targetEpisode: 6, span: { first: 6, last: 10 } }])
    await scanLibraryFolders({ force: true })
    assert.equal(libraryHasEpisode(SHOW, 7), true)
    markWrong({ mediaId: SHOW, episode: 7, hash: SIX, paths: [onDisk(6)] })
    removeDiskPaths([onDisk(6)])
    await scanLibraryFolders({ force: true })
    assert.equal(onDisk(6) in libraryDiskMap.value, false)
    unmarkWrong({ mediaId: SHOW, episode: 7, hash: SIX })
    await scanLibraryFolders({ force: true })
    assert.equal(libraryHasEpisode(SHOW, 7), true, 'the way back')
  })

  await ok('"Wrong show…", then Undo: the file is exactly what it was, an earlier answer or a proven file of several episodes', async () => {
    const { startWrongShow } = await import('../common/modules/library/wrongShowFlow.js')
    let undo = null
    globalThis.__toast.success = (_, o) => { undo = o.action.onClick }
    const path = 'D:\\Usenet\\02.mkv'
    for (const was of [{ mediaId: 5, episode: 1, mtime: 3, size: 4, byViewer: true }, { mediaId: 5, episode: 6, mtime: 3, size: 4, span: { first: 6, last: 10 }, proven: true }]) {
      const answer = () => {
        assert.equal(startWrongShow({ card: { media: { id: 5 }, files: [{ path, ...was }] }, episode: was.episode }), true)
        globalThis.__search.fileEdit({ id: 9 })
        globalThis.__picker.onChoose({ mediaId: 9, episode: 2 })
        assert.equal(libraryDiskMap.value[path].mediaId, 9)
      }
      libraryDiskMap.value = { ...libraryDiskMap.value, [path]: was }
      answer()
      undo()
      assert.deepEqual(libraryDiskMap.value[path], was)
      assert.deepEqual(globalThis.__kept.libraryDiskMap[path], was, 'and it is kept so')
      answer()
      const first = undo
      libraryDiskMap.value = { ...libraryDiskMap.value, [path]: { mediaId: 11, episode: 1, mtime: 3, size: 4, byViewer: true } }
      first()
      assert.equal(libraryDiskMap.value[path].mediaId, 11, 'a later answer is not undone by an earlier line')
    }
  })

  await ok('the words', async () => {
    assert.equal(core.WRONG_EPISODE, 'Replace wrong episode')
    assert.equal(core.WRONG_EPISODE_HINT, 'Pauses & skips this release, then grabs another')
    assert.equal(core.markedNote([6]), 'Marked as the wrong episode. Shiro will not take it for episode 6 again.')
    assert.equal(core.markedNote([7, 6, 6]), 'Marked as the wrong episode. Shiro will not take it for episodes 6 and 7 again.')
    assert.equal(core.markedNote([]), '')
    assert.equal(core.reportedLine('taking'), 'Getting another download. The wrong one is paused and stays in Downloads.')
    assert.equal(core.reportedLine('choose'), 'Choose another download. The wrong one is paused and stays in Downloads.')
    assert.equal(core.reportedLine('none', { downloads: 2 }), 'No other download yet. Shiro keeps looking. The 2 wrong ones are paused and stay in Downloads.')
    assert.equal(core.countsAgainLine(6), 'This download counts as episode 6 again.')
  })

  clearTimeout(watchdog)
  console.log(`wrong-episode selftest: ${passed} passed`)
  process.exit(0)
} catch (error) {
  console.error(error)
  process.exit(1)
}
