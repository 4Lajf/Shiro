/**
 * Run: node --experimental-default-type=module common/modules/library/selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  barWidths,
  resolveAiredCount,
  resolveBarTotal,
  resolveTotalCount,
  resolveScanMatch,
  uniqueEpisodeCount,
  episodeBarSlots,
  episodeBarDiskRuns,
  episodeRanges,
  nextEpisodeRange,
  pixelCells,
  UNKNOWN_EPISODE_TOTAL
} from './episodeMath.js'
import { buildLibraryCard } from './aggregate.js'
import { savedOfflineWords } from '../../routes/library/components/downloadWords.js'
import { verifyMapEntries, mergeDiskEntries, groupFilesByMedia, matchByViewer, matchAutomaticallyAgain, sameFolderSameShow, viewerMatches, episodeInMap } from './diskMapVerify.js'

// Whether the Library's list holds an episode (half-built audit HB05): what Home and automatic downloads ask about files the
// torrent engine does not hold.
{
  const map = {
    'D:/Anime/Show - 03.mkv': { mediaId: 7, episode: 3, mtime: 1, size: 5 },
    'D:/Anime/Other - 01.mkv': { mediaId: 8, episode: 1, mtime: 1, size: 5 },
    'D:/Anime/Guess - 04.mkv': { mediaId: 7, episode: 4, mtime: 1, size: 5, unsure: true },
    'D:/Anime/Mine - 05.mkv': { mediaId: 7, episode: 5, mtime: 1, size: 5, byViewer: true }
  }
  assert.equal(episodeInMap(map, 7, 3), true)
  assert.equal(episodeInMap(map, '7', '3'), true, 'numbers as text are the same numbers')
  assert.equal(episodeInMap(map, 7, 1), false, 'another show\'s episode 1')
  assert.equal(episodeInMap(map, 8, 3), false)
  assert.equal(episodeInMap(map, 7, 4), false, 'a match made while AniList could not be asked is a guess: it does not keep a download from starting')
  assert.equal(episodeInMap(map, 7, 5), true, 'the viewer\'s own match counts')
  for (const [id, episode] of [[null, 3], [7, null], [undefined, undefined], ['x', 3]]) assert.equal(episodeInMap(map, id, episode), false)
  assert.equal(episodeInMap(null, 7, 3), false)
  assert.equal(episodeInMap({ ...map, '/new': { mediaId: 8, episode: 3 } }, 8, 3), true, 'a file that came shows at once')
  assert.equal(episodeInMap(Object.fromEntries(Object.entries(map).filter(([, e]) => e.mediaId !== 7)), 7, 3), false, 'and one that went')
  { // Home asks for hundreds of episodes at every download report: 1,200 took 16 seconds with this many files
    const many = Object.fromEntries(Array.from({ length: 10_000 }, (_, i) => [`/shows/${i}.mkv`, { mediaId: 1000 + Math.floor(i / 12), episode: i % 12 + 1 }]))
    const { user } = process.cpuUsage()
    let found = 0
    for (let i = 0; i < 1_200; i++) if (episodeInMap(many, i % 2 ? 1000 + i % 800 : 5, i % 12 + 1)) found++
    assert.equal(found, 600)
    assert.ok(process.cpuUsage().user - user < 1_000_000, 'the library is gone through once, not for each')
  }
  assert.equal(episodeInMap({}, 7, 3), false)
  // What the app records for a file it saved itself goes through the same merge as a scan's (an episode number is needed).
  const { next, changed } = mergeDiskEntries({}, [{ path: 'D:/Downloads/Show - 03.mkv', mediaId: 7, episode: 3, mtime: 0, size: 5 }])
  assert.equal(changed, true)
  assert.equal(episodeInMap(next, 7, 3), true)
}
import { rememberedAnswer, nextUnmatched, UNMATCHED_KEEP_MS } from './scanMemory.js'
import { flattenUserLists, BUCKET_STATUSES, STATUSES, watchingMedia, libraryTabCounts } from './lists.js'
import { formatBytes, showBytes, libraryBytes, heldBytes, otherDownloadBytes, watchedAndFinished, driveUsage } from './storage.js'
import { fileNameOf } from './paths.js'
import { noteEpisodeZero } from '../anime/nextEpisode.js'
import { nextPlayEpisode, nextDownloadEpisode, availableEpisodes, episodeHasDownload, hashReferencesOtherMedia, hashEpisodesForMedia, pathInsideDownload, planRemoval, episodesGone, removalAfterDelete, deleteQuestion, freedBytes, torrentInfoByMedia } from './actions.js'

let passed = 0
/**
 * @param {string} name
 * @param {() => void} fn
 */
function ok (name, fn) {
  try { fn(); passed++; console.log(`  ✓ ${name}`) }
  catch (e) { console.error(`  ✗ ${name}`); console.error(e); process.exitCode = 1 }
}

console.log('episodeMath')
ok('bar layers nest when disk <= aired', () => {
  const w = barWidths({ watched: 4, onDisk: 7, aired: 8, total: 28 })
  assert.ok(w.watched <= w.onDisk && w.onDisk <= w.aired && w.aired <= 1)
  assert.equal(w.overflowDisk, false)
})
ok('disk overflow flagged when onDisk > aired', () => {
  const w = barWidths({ watched: 2, onDisk: 12, aired: 8, total: 12 })
  assert.equal(w.overflowDisk, true)
  assert.ok(w.onDisk > w.aired)
})
ok('unknown total stays 0 (UI shows ?), does not collapse to aired', () => {
  assert.equal(resolveTotalCount({ episodes: null, nextAiringEpisode: { episode: 4 }, status: 'RELEASING' }), 0)
  assert.equal(resolveTotalCount({ episodes: 13 }), 13)
})
ok('bar total assumes 12 when unknown so unreleased is blank', () => {
  assert.equal(resolveBarTotal({ total: 0, aired: 3, watched: 1 }), UNKNOWN_EPISODE_TOTAL)
  const w = barWidths({ watched: 1, onDisk: 1, aired: 3, total: resolveBarTotal({ total: 0, aired: 3, watched: 1 }) })
  assert.ok(w.aired < 1, 'aired should not fill the whole bar')
  assert.ok(Math.abs(w.aired - 3 / 12) < 1e-9)
  assert.ok(Math.abs(w.watched - 1 / 12) < 1e-9)
})
ok('aired from nextAiringEpisode', () => {
  assert.equal(resolveAiredCount({ nextAiringEpisode: { episode: 9 }, airingSchedule: { nodes: [] } }), 8)
})
ok('nextAiringEpisode wins over inflated schedule (unknown totals)', () => {
  const now = Math.floor(Date.now() / 1000) - 60
  assert.equal(resolveAiredCount({
    nextAiringEpisode: { episode: 3 },
    airingSchedule: {
      nodes: [
        { episode: 1, airingAt: now },
        { episode: 2, airingAt: now },
        { episode: 8, airingAt: now }
      ]
    }
  }), 2)
})
ok('unique episodes', () => {
  assert.equal(uniqueEpisodeCount([{ episode: 1 }, { episode: 1 }, { episode: 2 }]), 2)
})
ok('pixelCells: whole screen pixels, equal gaps, flush with both ends, cells within one pixel (owner: sections not equal)', () => {
  // The live 2.5 Jigen no Ririsa row: 24 cells across 465.3 CSS px at 125 %.
  for (const [n, css, dpr] of [[24, 465.3, 1.25], [25, 465.3, 1.25], [11, 465.3, 1.25], [52, 300, 1], [13, 120.5, 2]]) {
    const { width, cells } = pixelCells(n, css, dpr)
    assert.equal(cells.length, n)
    assert.equal(cells[0].x, 0, 'starts at the left end of the bar')
    assert.equal(cells.at(-1).x + cells.at(-1).w, width, 'ends at the right end of the bar')
    for (const c of cells) assert.ok(Number.isInteger(c.x) && Number.isInteger(c.w), 'whole pixels')
    const gaps = new Set(cells.slice(1).map((c, i) => c.x - (cells[i].x + cells[i].w)))
    assert.equal(gaps.size, 1, `one gap size for ${n}`)
    const ws = cells.map((c) => c.w)
    assert.ok(Math.max(...ws) - Math.min(...ws) <= 1, 'cells within one pixel')
  }
  assert.equal(pixelCells(0, 400), null)
  assert.equal(pixelCells(10, 0), null, 'not measured yet')
  assert.deepEqual(pixelCells(3, 3).cells.map((c) => c.w), [1, 1, 1], 'too narrow for gaps: no gaps')
})
ok('episodeBarSlots: sparse on-disk episodes light individual slots', () => {
  const { slots } = episodeBarSlots({ watched: 0, availableEpisodes: [3], aired: 5, total: 12 })
  assert.equal(slots[0].onDisk, false)
  assert.equal(slots[1].onDisk, false)
  assert.equal(slots[2].onDisk, true)
  assert.equal(slots[2].watched, false)
})
ok('episodeBarSlots: watched fills from ep 1, disk only where available', () => {
  const { slots } = episodeBarSlots({ watched: 1, availableEpisodes: [2], aired: 4, total: 12 })
  assert.equal(slots[0].watched, true)
  assert.equal(slots[0].onDisk, false)
  assert.equal(slots[1].watched, false)
  assert.equal(slots[1].onDisk, true)
})
ok('episodeBarDiskRuns: sparse episode lights one span', () => {
  const { runs } = episodeBarDiskRuns({ availableEpisodes: [3], aired: 5, total: 12 })
  assert.equal(runs.length, 1)
  assert.deepEqual(runs[0], { start: 3, end: 3, left: 2 / 12, width: 1 / 12 })
})
ok('episodeBarDiskRuns: consecutive episodes merge into one run', () => {
  const { runs } = episodeBarDiskRuns({ availableEpisodes: [2, 3, 4], aired: 6, total: 12 })
  assert.equal(runs.length, 1)
  assert.deepEqual(runs[0], { start: 2, end: 4, left: 1 / 12, width: 3 / 12 })
})
ok('episodeBarDiskRuns: gaps split runs', () => {
  const { runs } = episodeBarDiskRuns({ availableEpisodes: [1, 3, 4], aired: 6, total: 12 })
  assert.equal(runs.length, 2)
  assert.deepEqual(runs[0], { start: 1, end: 1, left: 0, width: 1 / 12 })
  assert.deepEqual(runs[1], { start: 3, end: 4, left: 2 / 12, width: 2 / 12 })
})
ok('the bar of a show with an episode 0: its files light their own cells, and are named by their own numbers', () => {
  const disk = { availableEpisodes: [0, 1, 12], first: 0, aired: 13, total: 13 }
  assert.deepEqual(episodeBarSlots(disk).slots.filter(slot => slot.onDisk).map(slot => slot.episode), [1, 2, 13])
  assert.deepEqual(episodeBarDiskRuns(disk).runs, [{ start: 0, end: 1, left: 0, width: 2 / 13 }, { start: 12, end: 12, left: 12 / 13, width: 1 / 13 }])
  assert.deepEqual(episodeBarDiskRuns({ ...disk, availableEpisodes: [0, 13], first: 1 }).runs.map(run => run.start), [13], 'no cell for a 0 the show does not have')
})
ok('several episodes saved on this device are told of once', () => {
  const ok = { ok: true }
  const full = { ok: false, said: 'No room.' }
  assert.deepEqual(savedOfflineWords([ok, ok, ok], 'Show'), { kind: 'success', title: 'Saved 3 episodes for offline viewing', text: 'Show' })
  assert.deepEqual(savedOfflineWords([ok, full, full], 'Show'), { kind: 'warning', title: 'Saved 1 of 3 episodes for offline viewing', text: 'Show\nNo room.' })
  assert.deepEqual(savedOfflineWords([full], 'Show'), { kind: 'error', title: 'Could not save episodes offline', text: 'Show\nNo room.' })
  assert.equal(savedOfflineWords([{ ok: false, cancelled: true }], 'Show'), null)
  assert.equal(savedOfflineWords([ok, { ok: false, cancelled: true }], 'Show').title, 'Saved 1 episode for offline viewing')
})
ok('resolveScanMatch: file resolves fully -> matched as-is', () => {
  assert.deepEqual(resolveScanMatch({ fileMediaId: 5, fileEpisode: 3 }), { mediaId: 5, episode: 3 })
})
ok('resolveScanMatch: folder identifies show but file has no episode -> unmatched (no synthetic episode 1)', () => {
  assert.equal(resolveScanMatch({ fileMediaId: undefined, fileFailed: true, fileEpisode: undefined, folderMediaId: 5, folderFailed: false }), null)
})
ok('resolveScanMatch: folder identifies show, file supplies real episode -> matched', () => {
  assert.deepEqual(resolveScanMatch({ fileMediaId: undefined, fileFailed: true, fileEpisode: 7, folderMediaId: 5, folderFailed: false }), { mediaId: 5, episode: 7 })
})
ok('resolveScanMatch: folder probe also fails -> unmatched', () => {
  assert.equal(resolveScanMatch({ fileMediaId: undefined, fileFailed: true, fileEpisode: undefined, folderMediaId: undefined, folderFailed: true }), null)
})
ok('resolveScanMatch: a file named for two episodes is both of them', () => {
  const match = resolveScanMatch({ fileMediaId: 5, fileEpisode: '3 ~ 4' })
  assert.deepEqual(match, { mediaId: 5, episode: 3, span: { first: 3, last: 4 } })
  assert.deepEqual(resolveScanMatch({ fileMediaId: 5, fileEpisode: ['03', '04'] }), match)
  const card = buildLibraryCard({ media: { id: 5 }, diskFiles: [match, { episode: 5 }] })
  assert.equal(card.onDisk, 3)
  assert.deepEqual([...availableEpisodes(card)], [3, 4, 5])
  assert.equal(resolveScanMatch({ fileMediaId: 5, fileEpisode: '1 ~ 26' }), null, 'a season in one name is no file\'s')
})
ok('a half episode counts as none of the show\'s episodes', () => {
  assert.equal(uniqueEpisodeCount([{ episode: 7 }, { episode: 7.5 }, { episode: 8 }]), 2)
  assert.equal(nextPlayEpisode({ watched: 7, files: [{ episode: 7.5 }, { episode: 8 }] }), 8)
})
ok('a show with an episode 0 goes on with the episode its list count stands at', () => {
  const card = { media: { id: 146065 }, watched: 5, aired: 13, files: [] }
  noteEpisodeZero(146065, true)
  assert.equal(nextPlayEpisode(card), 5)
  assert.equal(nextDownloadEpisode(card), 5)
  assert.equal(nextDownloadEpisode({ ...card, watched: 13 }), null)
  assert.equal(nextDownloadEpisode({ ...card, watched: 12 }), 12, 'the last of 0 to 12')
  assert.equal(nextDownloadEpisode({ ...card, media: { id: 1 } }), 6)
})
ok('resolveScanMatch: no media at all -> unmatched', () => {
  assert.equal(resolveScanMatch({}), null)
})
ok('episodeRanges: a long show is covered to its last episode, a hundred at a time', () => {
  assert.deepEqual(episodeRanges(12), [{ start: 1, end: 12 }])
  assert.deepEqual(episodeRanges(100), [{ start: 1, end: 100 }])
  const long = episodeRanges(1155)
  assert.equal(long.length, 12)
  assert.deepEqual(long[1], { start: 101, end: 200 })
  assert.deepEqual(long.at(-1), { start: 1101, end: 1155 })
  assert.deepEqual(episodeRanges(0), [])
})
ok('nextEpisodeRange: the list opens on the range of the next episode to watch', () => {
  assert.deepEqual(nextEpisodeRange(0, 12), { episode: 1, index: 0 })
  assert.deepEqual(nextEpisodeRange(99, 1155), { episode: 100, index: 0 })
  assert.deepEqual(nextEpisodeRange(100, 1155), { episode: 101, index: 1 })
  assert.deepEqual(nextEpisodeRange(1150, 1155), { episode: 1151, index: 11 })
  assert.deepEqual(nextEpisodeRange(1155, 1155), { episode: 1, index: 0 }, 'a show watched to its end opens from the start')
})

console.log('aggregate')
ok('builds card counts', () => {
  const media = {
    id: 1,
    title: { userPreferred: 'Test', english: 'Test', romaji: 'Test' },
    episodes: 12,
    status: 'RELEASING',
    nextAiringEpisode: { episode: 6 },
    airingSchedule: { nodes: [] },
    mediaListEntry: { progress: 3, status: 'CURRENT', score: 8 }
  }
  const card = buildLibraryCard({
    media,
    diskFiles: [
      { path: '/a/01.mkv', episode: 1, mtime: 1, size: 1, source: 'scan' },
      { path: '/a/02.mkv', episode: 2, mtime: 1, size: 1, source: 'scan' },
      { path: '/a/04.mkv', episode: 4, mtime: 1, size: 1, source: 'scan' }
    ],
    torrentEpisodes: [3],
    torrentHashes: ['abc']
  })
  assert.equal(card.watched, 3)
  assert.equal(card.onDisk, 4) // 1,2,3,4
  assert.equal(card.aired, 5)
  assert.equal(card.total, 12)
  assert.deepEqual(card.torrentEpisodes, [3])
  assert.deepEqual(card.torrentHashes, ['abc'])
})

console.log('diskMapVerify')
ok('drops paths that no longer exist', () => {
  const map = {
    '/a/01.mkv': { mediaId: 1, episode: 1, mtime: 1, size: 1 },
    '/a/02.mkv': { mediaId: 1, episode: 2, mtime: 1, size: 1 }
  }
  const { removed, kept } = verifyMapEntries(map, { '/a/01.mkv': true, '/a/02.mkv': false })
  assert.deepEqual(removed, ['/a/02.mkv'])
  assert.deepEqual(Object.keys(kept), ['/a/01.mkv'])
})
ok('keeps every entry when all exist', () => {
  const map = { '/a/01.mkv': { mediaId: 1, episode: 1, mtime: 1, size: 1 } }
  const { removed, kept } = verifyMapEntries(map, { '/a/01.mkv': true })
  assert.equal(removed.length, 0)
  assert.deepEqual(kept, map)
})
ok('handles an empty map', () => {
  const { removed, kept } = verifyMapEntries({}, {})
  assert.deepEqual(removed, [])
  assert.deepEqual(kept, {})
})
ok('mergeDiskEntries: a rescan that finds the same files changes nothing', () => {
  const map = { '/a/01.mkv': { mediaId: 1, episode: 1, mtime: 5, size: 9 } }
  const same = mergeDiskEntries(map, [{ path: '/a/01.mkv', mediaId: 1, episode: 1, mtime: 5, size: 9 }])
  assert.equal(same.changed, false)
  const grown = mergeDiskEntries(map, [{ path: '/a/01.mkv', mediaId: 1, episode: 1, mtime: 5, size: 9 }, { path: '/a/02.mkv', mediaId: 1, episode: 2 }])
  assert.equal(grown.changed, true)
  assert.deepEqual(grown.next['/a/02.mkv'], { mediaId: 1, episode: 2, mtime: 0, size: 0 })
  assert.equal(mergeDiskEntries(map, [{ path: '/a/01.mkv', mediaId: 1, episode: 1, mtime: 6, size: 9 }]).changed, true, 'a rewritten file is a change')
  assert.equal(mergeDiskEntries(map, [{ path: '/a/03.mkv', mediaId: 1 }]).changed, false, 'an entry with no episode is not stored')
})
ok('groupFilesByMedia: each show gets its own files', () => {
  const grouped = groupFilesByMedia({
    '/a/01.mkv': { mediaId: 1, episode: 1, mtime: 5, size: 9 },
    '/b/01.mkv': { mediaId: 2, episode: 1, mtime: 0, size: 0 },
    '/a/02.mkv': { mediaId: 1, episode: 2, mtime: 0, size: 0 }
  })
  assert.deepEqual(grouped.get(1).map(f => f.path), ['/a/01.mkv', '/a/02.mkv'])
  assert.deepEqual(grouped.get(2), [{ path: '/b/01.mkv', episode: 1, mtime: 0, size: 0, source: 'scan' }])
  assert.equal(grouped.get(3), undefined)
})

console.log('lists (flattenUserLists)')
ok('buckets every status, empty response', () => {
  const buckets = flattenUserLists({})
  assert.deepEqual(Object.keys(buckets), BUCKET_STATUSES)
  for (const status of BUCKET_STATUSES) assert.deepEqual(buckets[status], [])
})
ok('AniList: keys by list.status, pushes entry.media', () => {
  const buckets = flattenUserLists({
    data: {
      MediaListCollection: {
        lists: [
          { status: 'CURRENT', entries: [{ media: { id: 1 } }, { media: { id: 2 } }] },
          { status: 'PLANNING', entries: [{ media: { id: 3 } }] },
          { status: 'UNKNOWN_STATUS', entries: [{ media: { id: 99 } }] }
        ]
      }
    }
  })
  assert.deepEqual(buckets.CURRENT.map(m => m.id), [1, 2])
  assert.deepEqual(buckets.PLANNING.map(m => m.id), [3])
  assert.deepEqual(buckets.COMPLETED, [])
})
ok('MAL: filters MediaList by my_list_status.status, pushes node', () => {
  const buckets = flattenUserLists({
    data: {
      MediaList: [
        { node: { id: 10, my_list_status: { status: 'watching' } } },
        { node: { id: 11, my_list_status: { status: 'plan_to_watch' } } },
        { node: { id: 12, my_list_status: { status: 'completed' } } }
      ]
    }
  })
  assert.deepEqual(buckets.PLANNING.map(n => n.id), [11])
  assert.deepEqual(buckets.COMPLETED.map(n => n.id), [12])
})
ok('MAL: REPEATING mirrors CURRENT and promotes completed is_rewatching entries', () => {
  const buckets = flattenUserLists({
    data: {
      MediaList: [
        { node: { id: 10, my_list_status: { status: 'watching' } } },
        { node: { id: 15, my_list_status: { status: 'completed', is_rewatching: true, num_episodes_watched: 3 } } },
        { node: { id: 16, my_list_status: { status: 'completed', is_rewatching: false, num_episodes_watched: 12 } } }
      ]
    }
  })
  assert.deepEqual(buckets.CURRENT.map(n => n.id), [10])
  assert.deepEqual(buckets.REPEATING.map(n => n.id), [10, 15])
  assert.deepEqual(buckets.COMPLETED.map(n => n.id), [16])
  assert.deepEqual(watchingMedia(buckets).map(n => n.id), [10, 15])
})
ok('MAL: attaches AniList-shaped mediaListEntry (progress/status/score) from my_list_status', () => {
  const buckets = flattenUserLists({
    data: {
      MediaList: [
        { node: { id: 10, my_list_status: { status: 'watching', num_episodes_watched: 7, score: 8 } } },
        { node: { id: 11, my_list_status: { status: 'completed', num_episodes_watched: 24, score: 0 } } }
      ]
    }
  })
  assert.deepEqual(buckets.CURRENT[0].mediaListEntry, { progress: 7, status: 'CURRENT', score: 8, repeat: 0 })
  assert.deepEqual(buckets.COMPLETED[0].mediaListEntry, { progress: 24, status: 'COMPLETED', score: 0, repeat: 0 })
})
ok('MAL: missing num_episodes_watched/score normalize to 0, not undefined/NaN', () => {
  const buckets = flattenUserLists({
    data: { MediaList: [{ node: { id: 12, my_list_status: { status: 'plan_to_watch' } } }] }
  })
  assert.deepEqual(buckets.PLANNING[0].mediaListEntry, { progress: 0, status: 'PLANNING', score: 0, repeat: 0 })
})
ok('library tabs: Watching merges CURRENT + REPEATING (deduped)', () => {
  const lists = flattenUserLists({
    data: {
      MediaListCollection: {
        lists: [
          { status: 'CURRENT', entries: [{ media: { id: 1 } }, { media: { id: 2 } }] },
          { status: 'REPEATING', entries: [{ media: { id: 3 } }] }
        ]
      }
    }
  })
  assert.deepEqual(watchingMedia(lists).map(m => m.id), [1, 2, 3])
  assert.deepEqual(libraryTabCounts(lists), {
    CURRENT: 3,
    PLANNING: 0,
    PAUSED: 0,
    COMPLETED: 0,
    DROPPED: 0
  })
  assert.deepEqual(STATUSES, ['CURRENT', 'PLANNING', 'PAUSED', 'COMPLETED', 'DROPPED'])
})
ok('library tabs: MAL watching count dedupes mirrored rewatch bucket', () => {
  const lists = flattenUserLists({
    data: { MediaList: [{ node: { id: 10, my_list_status: { status: 'watching' } } }] }
  })
  assert.equal(libraryTabCounts(lists).CURRENT, 1)
})

console.log('actions')
ok('nextPlayEpisode: prefers next on-disk episode ahead of watched', () => {
  const card = { watched: 2, files: [{ episode: 1 }, { episode: 3 }, { episode: 5 }] }
  assert.equal(nextPlayEpisode(card), 3)
})
ok('nextPlayEpisode: falls back to watched + 1 when nothing further is on disk', () => {
  const card = { watched: 2, files: [{ episode: 1 }, { episode: 2 }] }
  assert.equal(nextPlayEpisode(card), 3)
})
ok('nextPlayEpisode: falls back to watched + 1 with no files at all', () => {
  assert.equal(nextPlayEpisode({ watched: 4, files: [] }), 5)
})
ok('nextDownloadEpisode: first missing aired episode after watched', () => {
  const card = { watched: 1, aired: 5, files: [{ episode: 2 }, { episode: 4 }] }
  assert.equal(nextDownloadEpisode(card), 3)
})
ok('nextDownloadEpisode: null when fully caught up to aired', () => {
  const card = { watched: 3, aired: 3, files: [{ episode: 1 }, { episode: 2 }, { episode: 3 }] }
  assert.equal(nextDownloadEpisode(card), null)
})
ok('nextDownloadEpisode: null when nothing has aired past watched', () => {
  assert.equal(nextDownloadEpisode({ watched: 5, aired: 5, files: [] }), null)
})
ok('availableEpisodes: unions on-disk files and torrent-tracked episodes', () => {
  const card = { files: [{ episode: 1 }, { episode: 2 }], torrentEpisodes: [2, 3] }
  assert.deepEqual([...availableEpisodes(card)].sort((a, b) => a - b), [1, 2, 3])
})
ok('availableEpisodes: coerces string episode numbers so Set lookups match', () => {
  const card = { files: [{ episode: '2', path: '/a/02.mkv' }], torrentEpisodes: ['3'] }
  const avail = availableEpisodes(card)
  assert.equal(avail.has(2), true)
  assert.equal(avail.has(3), true)
  // Set stores numbers only — string keys must not match
  assert.equal(/** @type {Set<unknown>} */ (avail).has('2'), false)
})
ok('episodeHasDownload: true for path or torrent episode', () => {
  const card = { files: [{ episode: 2, path: '/a/02.mkv' }], torrentEpisodes: [4] }
  assert.equal(episodeHasDownload(card, 2), true)
  assert.equal(episodeHasDownload(card, 4), true)
  assert.equal(episodeHasDownload(card, 3), false)
  assert.equal(episodeHasDownload(card, '2'), true)
})
ok('nextPlayEpisode: treats a torrent-only episode (no disk file yet) as available', () => {
  const card = { watched: 2, files: [], torrentEpisodes: [3] }
  assert.equal(nextPlayEpisode(card), 3)
})
ok('nextPlayEpisode: falls back to watched + 1 when neither files nor torrentEpisodes cover it', () => {
  const card = { watched: 4, files: [{ episode: 1 }], torrentEpisodes: [2] }
  assert.equal(nextPlayEpisode(card), 5)
})
ok('nextDownloadEpisode: a torrent-tracked episode is not "missing" even without a disk file', () => {
  const card = { watched: 1, aired: 4, files: [{ episode: 4 }], torrentEpisodes: [2, 3] }
  assert.equal(nextDownloadEpisode(card), null)
})
ok('nextDownloadEpisode: still reports a gap neither files nor torrentEpisodes cover', () => {
  const card = { watched: 1, aired: 4, files: [{ episode: 4 }], torrentEpisodes: [3] }
  assert.equal(nextDownloadEpisode(card), 2)
})
ok('hashReferencesOtherMedia: unknown entry is conservative (treated as other media)', () => {
  assert.equal(hashReferencesOtherMedia(null, 1), true)
})
ok('hashReferencesOtherMedia: top-level mediaId belongs to another show', () => {
  assert.equal(hashReferencesOtherMedia({ mediaId: 2 }, 1), true)
})
ok('hashReferencesOtherMedia: exclusive to this mediaId -> false', () => {
  assert.equal(hashReferencesOtherMedia({ mediaId: 1 }, 1), false)
})
ok('hashReferencesOtherMedia: batch release with another mediaId in files[]', () => {
  assert.equal(hashReferencesOtherMedia({ mediaId: 1, files: [{ mediaId: 1 }, { mediaId: 2 }] }, 1), true)
})
ok('hashReferencesOtherMedia: batch release exclusive to this mediaId across files[]', () => {
  assert.equal(hashReferencesOtherMedia({ mediaId: 1, files: [{ mediaId: 1 }, { mediaId: 1 }] }, 1), false)
})
ok('torrentInfoByMedia: a pack counts for each show in it, a single download for its own show', () => {
  const info = torrentInfoByMedia([
    { hash: 'pack', item: { mediaId: 1, files: [{ mediaId: 1, episode: 2 }, { mediaId: 1, episode: 1 }, { mediaId: 2, episode: 1 }] } },
    { hash: 'single', item: { mediaId: 1, episode: 7 } },
    { hash: 'whole', item: { mediaId: 3 } },
    { hash: 'unknown', item: null }
  ])
  assert.deepEqual(info.get(1), { episodes: [1, 2, 7], hashes: ['pack', 'single'] })
  assert.deepEqual(info.get(2), { episodes: [1], hashes: ['pack'] })
  assert.deepEqual(info.get(3), { episodes: [], hashes: ['whole'] })
  assert.equal(info.size, 3)
})
ok('hashEpisodesForMedia: a pack lists only this show\'s episodes', () => {
  const pack = { mediaId: 1, files: [{ mediaId: 1, episode: 2 }, { mediaId: 1, episode: 1 }, { mediaId: 2, episode: 1 }, { mediaId: 1 }] }
  assert.deepEqual(hashEpisodesForMedia(pack, 1), [1, 2])
  assert.deepEqual(hashEpisodesForMedia({ mediaId: 1, episode: 5 }, 1), [5])
  assert.deepEqual(hashEpisodesForMedia({ mediaId: 2, episode: 5 }, 1), [])
  assert.deepEqual(hashEpisodesForMedia(null, 1), [])
})
ok('a download whose name is written differently on disk is known by its folder, and another show\'s files in it stay', () => {
  const name = 'Re:Zero + Other?'
  assert.equal(pathInsideDownload('D:\\dl\\Re_Zero + Other_\\Re Zero - 01.mkv', name), true)
  assert.equal(pathInsideDownload('D:\\dl\\Show\\01.mkv', 'Show...'), true, 'Windows drops dots at the end')
  const pack = { hash: 'pack', name, item: { mediaId: 1, files: [{ mediaId: 1, episode: 1 }] } }
  const plan = planRemoval({ mediaId: 1, files: [{ path: 'D:\\dl\\Re_Zero + Other_\\Re Zero - 01.mkv', episode: 1 }], torrents: [pack], others: ['D:\\dl\\Re_Zero + Other_\\Other - 01.mkv'] })
  assert.deepEqual([plan.removeHashes, plan.keptHashes, plan.paths], [[], ['pack'], []])
  const unlisted = { hash: 'shared', item: { mediaId: 1, files: [{ mediaId: 1, episode: 1, seasonalFilePath: 'Pack/Re: Zero - 01.mkv' }, { mediaId: 2, episode: 1 }] } }
  assert.deepEqual(planRemoval({ mediaId: 1, files: [{ path: 'D:\\dl\\Pack\\Re_ Zero - 01.mkv', episode: 1 }], torrents: [unlisted] }).paths, [])
})
ok('a download\'s file named for two episodes counts as both', () => {
  const item = { mediaId: 1, files: [{ mediaId: 1, episode: '3 ~ 4' }] }
  assert.deepEqual(torrentInfoByMedia([{ hash: 'a', item }]).get(1).episodes, [3, 4])
  assert.deepEqual(hashEpisodesForMedia(item, 1), [3, 4])
})
ok('pathInsideDownload: the download\'s name is one part of the path, on either kind of slash', () => {
  assert.equal(pathInsideDownload('D:\\Anime\\[Group] Show S1+S2\\Season 2\\01.mkv', '[Group] Show S1+S2'), true)
  assert.equal(pathInsideDownload('/media/anime/[Group] Show - 01.mkv', '[Group] Show - 01.mkv'), true)
  assert.equal(pathInsideDownload('D:\\Anime\\[Group] Show S1+S2 extras\\01.mkv', '[Group] Show S1+S2'), false)
  assert.equal(pathInsideDownload('D:\\Anime\\01.mkv', undefined), false)
})

// One show (1) with: a single episode of its own, a season pack of its own, and a pack it shares with show 2.
const ownEpisode = { hash: 'own-ep', name: '[G] Show - 07.mkv', item: { mediaId: 1, episode: 7 } }
const ownPack = { hash: 'own-pack', name: '[G] Show S1', item: { mediaId: 1, files: [{ mediaId: 1, episode: 1 }, { mediaId: 1, episode: 2 }, { mediaId: 1, episode: 3 }] } }
const sharedPack = { hash: 'shared', name: '[G] Show S1+S2', item: { mediaId: 1, files: [{ mediaId: 1, episode: 8 }, { mediaId: 2, episode: 1 }] } }
const showFiles = [
  { path: 'D:\\dl\\[G] Show - 07.mkv', episode: 7 },
  { path: 'D:\\dl\\[G] Show S1\\01.mkv', episode: 1 },
  { path: 'D:\\dl\\[G] Show S1+S2\\S1\\08.mkv', episode: 8 },
  { path: 'E:\\library\\Show\\09.mkv', episode: 9 },
  { path: '', episode: 3 }
]
ok('planRemoval (whole show): a download shared with another show stays, with this show\'s files in it', () => {
  const plan = planRemoval({ mediaId: 1, files: showFiles, torrents: [ownEpisode, ownPack, sharedPack] })
  assert.deepEqual(plan.removeHashes, ['own-ep', 'own-pack'])
  assert.deepEqual(plan.keptHashes, ['shared'])
  assert.deepEqual(plan.keptPaths, ['D:\\dl\\[G] Show S1+S2\\S1\\08.mkv'])
  assert.deepEqual(plan.paths, ['D:\\dl\\[G] Show - 07.mkv', 'D:\\dl\\[G] Show S1\\01.mkv', 'E:\\library\\Show\\09.mkv'])
  assert.deepEqual(plan.torrentEpisodes, [1, 2, 3, 7])
  assert.deepEqual(plan.alsoEpisodes, [])
})
ok('planRemoval: a file whose match is only a guess is never deleted', () => {
  const files = groupFilesByMedia({ '/t/guess - 01.mkv': { mediaId: 1, episode: 1, unsure: true }, '/t/sure - 01.mkv': { mediaId: 1, episode: 1 } }).get(1)
  for (const episode of [null, 1]) {
    const plan = planRemoval({ mediaId: 1, episode, files, torrents: [] })
    assert.deepEqual([plan.paths, plan.unsurePaths], [['/t/sure - 01.mkv'], ['/t/guess - 01.mkv']])
  }
})

ok('planRemoval: a shared download the client no longer lists (Persist Files off) still keeps its files, by their recorded names', () => {
  const unlisted = { hash: 'shared', item: { mediaId: 1, files: [{ mediaId: 1, episode: 8, parseObject: { file_name: '08.mkv' } }, { mediaId: 2, episode: 1, parseObject: { file_name: '01.mkv' } }] } }
  const plan = planRemoval({ mediaId: 1, files: showFiles, torrents: [unlisted] })
  assert.deepEqual(plan.keptPaths, ['D:\\dl\\[G] Show S1+S2\\S1\\08.mkv'])
  assert.ok(!plan.paths.includes('D:\\dl\\[G] Show S1+S2\\S1\\08.mkv'), 'the question says it stays, so it is not deleted')
})
ok('planRemoval (whole show): a download with no record of what it holds stays', () => {
  const plan = planRemoval({ mediaId: 1, files: [], torrents: [{ hash: 'unknown', name: 'x', item: null }] })
  assert.deepEqual(plan.removeHashes, [])
  assert.deepEqual(plan.keptHashes, ['unknown'])
})
ok('planRemoval (one episode): names the other episodes its own pack takes along', () => {
  const plan = planRemoval({ mediaId: 1, episode: 2, files: showFiles, torrents: [ownPack] })
  assert.deepEqual(plan.removeHashes, ['own-pack'])
  assert.deepEqual(plan.alsoEpisodes, [1, 3])
  assert.deepEqual(plan.paths, [], 'only episode 2\'s scanned files are in question')
})
ok('planRemoval (one episode): an episode in a shared download is left alone', () => {
  const plan = planRemoval({ mediaId: 1, episode: 8, files: showFiles, torrents: [sharedPack] })
  assert.deepEqual(plan.removeHashes, [])
  assert.deepEqual(plan.paths, [])
  assert.deepEqual(plan.keptHashes, ['shared'])
  assert.deepEqual(plan.keptPaths, ['D:\\dl\\[G] Show S1+S2\\S1\\08.mkv'])
})
ok('episodesGone (whole show): a file that failed to delete and a kept download are not reported', () => {
  const plan = planRemoval({ mediaId: 1, files: showFiles, torrents: [ownEpisode, sharedPack] })
  // Episode 9's delete failed; episode 1's file went; episode 7 went with its download; episode 8 stays in the shared pack.
  const gone = episodesGone({ plan, files: showFiles, deleted: ['D:\\dl\\[G] Show S1\\01.mkv'] })
  assert.deepEqual(gone, [1, 7])
})
ok('episodesGone (one episode): reports that episode only, and only when it went', () => {
  const plan = planRemoval({ mediaId: 1, episode: 2, files: showFiles, torrents: [ownPack] })
  assert.deepEqual(episodesGone({ plan, files: showFiles, deleted: [], episode: 2 }), [2])
  const failedPlan = planRemoval({ mediaId: 1, episode: 9, files: showFiles, torrents: [] })
  assert.deepEqual(episodesGone({ plan: failedPlan, files: showFiles, deleted: [], episode: 9 }), [])
  assert.deepEqual(episodesGone({ plan: failedPlan, files: showFiles, deleted: ['E:\\library\\Show\\09.mkv'], episode: 9 }), [9])
})
ok('removalAfterDelete: files on a drive that is not connected keep their show\'s downloads, and no episode is marked', () => {
  const plan = planRemoval({ mediaId: 1, files: showFiles, torrents: [ownEpisode, sharedPack] })
  const went = ['D:\\dl\\[G] Show S1\\01.mkv']
  const stayed = (code) => [{ path: 'E:\\library\\Show\\09.mkv', code }]
  assert.deepEqual(removalAfterDelete({ plan, files: showFiles, deleted: went, failed: stayed('not-connected') }), { removeHashes: [], episodes: [1] }, 'only the episode whose file went is marked, and no download is removed')
  const copyAway = [...showFiles, { path: 'E:\\library\\Show\\01.mkv', episode: 1 }]
  assert.deepEqual(removalAfterDelete({ plan: { ...plan, paths: [...plan.paths, 'E:\\library\\Show\\01.mkv'] }, files: copyAway, deleted: went, failed: [{ path: 'E:\\library\\Show\\01.mkv', code: 'not-connected' }] }).episodes, [], 'one with a copy on the drive that is away is not')
  // A file another program holds, and another show's file on a drive that is away, change nothing for this show.
  const asBefore = { removeHashes: plan.removeHashes, episodes: [1, 7] }
  assert.ok(plan.removeHashes.length)
  assert.deepEqual(removalAfterDelete({ plan, files: showFiles, deleted: went, failed: stayed('EBUSY') }), asBefore)
  assert.deepEqual(removalAfterDelete({ plan, files: showFiles, deleted: went, failed: [{ path: 'F:\\Other\\01.mkv', code: 'not-connected' }] }), asBefore)
  // One episode, its own download too.
  const one = planRemoval({ mediaId: 1, episode: 9, files: showFiles, torrents: [ownEpisode] })
  assert.deepEqual(removalAfterDelete({ plan: one, files: showFiles, failed: stayed('not-connected'), episode: 9 }), { removeHashes: [], episodes: [] })
})
// The question before a delete of several shows names all that goes. A show known only by its download (every show on a phone, one
// still downloading on a PC) was left out of it: on a phone nothing could be deleted, on a PC its download went unnamed.
{
  const own = (hash, mediaId, more) => ({ hash, name: `[G] Pack ${hash}`, bytes: 700, item: { mediaId, episode: 3 }, ...more })
  const entry = (title, mediaId, files, torrents, others = []) => ({ title, card: { files }, plan: planRemoval({ mediaId, files, torrents, others }) })
  ok('deleteQuestion: a phone\'s show, with a download and no scanned file, is named with its size and can be deleted', () => {
    const phone = entry('Show', 1, [], [own('a', 1)])
    assert.deepEqual(deleteQuestion([phone]), { shows: [{ title: 'Show', bytes: 700 }], keptBytes: 0 })
    assert.equal(freedBytes({ plan: phone.plan, removeHashes: phone.plan.removeHashes }), 700)
    assert.equal(freedBytes({ plan: phone.plan, removeHashes: [] }), 0, 'a download that stayed freed nothing')
  })
  ok('deleteQuestion: beside a show with scanned files, one with only a download is named too', () => {
    const scanned = entry('A', 1, [{ path: 'D:\\dl\\a.mkv', episode: 1, size: 100 }], [])
    const loading = entry('B', 2, [], [own('b', 2)])
    const justAdded = entry('C', 3, [], [own('c', 3, { bytes: 0 })])
    const nothing = entry('D', 4, [], [])
    const plans = [scanned, loading, justAdded, nothing]
    assert.deepEqual(deleteQuestion(plans).shows, [{ title: 'A', bytes: 100 }, { title: 'B', bytes: 700 }, { title: 'C', bytes: 0 }])
  })
  ok('deleteQuestion: a download\'s scanned files count once, and a pack taken in part never counts whole beside them', () => {
    const files = [{ path: 'D:\\dl\\[G] Pack a\\01.mkv', episode: 1, size: 300 }, { path: 'E:\\lib\\02.mkv', episode: 2, size: 50 }]
    assert.equal(deleteQuestion([entry('S', 1, files, [own('a', 1)])]).shows[0].bytes, 750)
    assert.equal(deleteQuestion([entry('S', 1, files, [own('a', 1, { bytes: 99_999, whole: true })])]).shows[0].bytes, 350)
    assert.equal(heldBytes([{ downloaded: 300 }, { downloaded: 0 }, {}]), 300)
    assert.equal(heldBytes(null), 0)
  })
  ok('planRemoval: a download stays when a file in it is listed under another show, or is only guessed', () => {
    const inside = 'D:\\dl\\[G] Pack a\\'
    const mine = { path: `${inside}01.mkv`, episode: 1, size: 300 }
    const shared = planRemoval({ mediaId: 1, files: [mine], torrents: [own('a', 1)], others: [`${inside}OVA.mkv`] })
    assert.deepEqual([shared.removeHashes, shared.keptHashes, shared.paths, shared.keptPaths], [[], ['a'], [], [mine.path]])
    const guess = { path: `${inside}02.mkv`, episode: 2, size: 300, unsure: true }
    for (const episode of [null, 1]) {
      const plan = planRemoval({ mediaId: 1, episode, files: [mine, guess], torrents: [own('a', 1)] })
      assert.deepEqual([plan.removeHashes, plan.paths, plan.unsurePaths.includes(mine.path)], [[], [], true])
    }
  })
  ok('planRemoval (one episode): an episode the download\'s record does not know of is named when its file is in it', () => {
    const files = [3, 4].map((episode) => ({ path: `D:\\dl\\[G] Pack a\\0${episode}.mkv`, episode, size: 1 }))
    assert.deepEqual(planRemoval({ mediaId: 1, episode: 3, files, torrents: [own('a', 1)] }).alsoEpisodes, [4])
  })
}
{
  const { notDeletedLine } = await import('./deletedWords.js')
  ok('notDeletedLine: a drive that is not connected is named as the reason, beside any other', () => {
    const away = 'The drive these files are on is not connected. Connect it, then delete again.'
    const busy = '1 file could not be deleted. A file may be open in the player or another program. Close it, then delete again.'
    assert.equal(notDeletedLine([{ code: 'not-connected' }, { code: 'not-connected' }]), away)
    assert.equal(notDeletedLine([{ code: 'EBUSY' }]), busy)
    assert.equal(notDeletedLine([{ code: 'not-connected' }, { code: 'EBUSY' }]), `${busy} ${away}`)
    assert.equal(notDeletedLine([]), '')
  })
}

// Space tools (owner 2026-11-10: "proper tools to manage space"; coordinator's changes: files counted once in the total, other
// downloads shown).
{
  const GB = 1024 ** 3
  const shared = { path: 'D:\\dl\\[G] Pack S1+S2\\08.mkv', size: 2 * GB }
  const a = { media: { id: 1, status: 'FINISHED', episodes: 12, mediaListEntry: { status: 'COMPLETED' } }, watched: 12, total: 12, files: [{ path: 'D:\\dl\\a01.mkv', size: 1 * GB }, shared] }
  const b = { media: { id: 2, status: 'FINISHED', episodes: 12, mediaListEntry: { status: 'CURRENT' } }, watched: 5, total: 12, files: [shared] }
  const c = { media: { id: 3, status: 'RELEASING', episodes: 24, mediaListEntry: { status: 'CURRENT' } }, watched: 24, total: 24, files: [{ path: 'E:\\lib\\c.mkv', size: GB / 2 }] }
  const d = { media: { id: 4, status: 'FINISHED', episodes: 1, mediaListEntry: { status: 'CURRENT' } }, watched: 1, total: 1, files: [] }
  ok('showBytes counts a shared file for each show; libraryBytes counts it once', () => {
    assert.equal(showBytes(a), 3 * GB)
    assert.equal(showBytes(b), 2 * GB)
    assert.equal(libraryBytes([a, b, c]), 3.5 * GB)
  })
  ok('watchedAndFinished: finished airing, watched to the end, files on disk', () => {
    assert.deepEqual(watchedAndFinished([a, b, c, d]), [1])
  })
  ok('otherDownloadBytes: downloads no show claims, each once, by what is on disk', () => {
    const torrents = [{ infoHash: 'AA', size: 4 * GB, progress: 1 }, { infoHash: 'bb', size: 2 * GB, progress: 0.5 }, { infoHash: 'cc', size: 1 * GB, downloaded: GB / 4 }, { infoHash: 'bb', size: 2 * GB, progress: 0.5 }]
    assert.equal(otherDownloadBytes(torrents, ['aa']), GB + GB / 4)
  })
  ok('driveUsage: the Library part of each drive, files once, by the drive in their path', () => {
    const drives = driveUsage([{ drive: 'D:\\', free: 100 * GB, total: 1000 * GB }, { drive: 'E:\\', free: 5 * GB, total: 50 * GB }], [a, b, c])
    assert.equal(drives[0].library, 3 * GB)
    assert.equal(drives[1].library, GB / 2)
  })
  ok('formatBytes: one decimal from GB up, whole numbers below', () => {
    assert.equal(formatBytes(0), '0 B')
    assert.equal(formatBytes(820 * 1024 ** 2), '820 MB')
    assert.equal(formatBytes(41.24 * GB), '41.2 GB')
    assert.equal(formatBytes(1.5 * 1024 ** 4), '1.5 TB')
  })
}

// The folder scan names a file to the resolver by its own name, never its whole path (on Windows the path became the title and
// no scanned file matched, 2026-11-10).
ok('fileNameOf: a Windows path, a forward-slash path and a bare name give the file name', () => {
  assert.equal(fileNameOf('C:\\Users\\me\\Anime\\[Test] Angel Beats! - 01.mkv'), '[Test] Angel Beats! - 01.mkv')
  assert.equal(fileNameOf('/home/me/Anime/Show/[SubsPlease] Show - 05 (1080p).mkv'), '[SubsPlease] Show - 05 (1080p).mkv')
  assert.equal(fileNameOf('Show - 01.mkv'), 'Show - 01.mkv')
  assert.equal(fileNameOf(''), '')
})

// Each file is looked up once (audit 2026-11-11, item 3): the temporary download folder stays in the Library beside a chosen
// folder, and opening the Library does not look its files up on AniList again.
ok('scan memory: a file the disk map holds unchanged is matched without a lookup; a changed one is looked up', () => {
  const diskMap = { '/t/a - 01.mkv': { mediaId: 1, episode: 1, mtime: 5, size: 9 } }
  assert.equal(rememberedAnswer({ path: '/t/a - 01.mkv', mtime: 5, size: 9 }, { diskMap, unmatched: {} }), 'matched')
  assert.equal(rememberedAnswer({ path: '/t/a - 01.mkv', mtime: 6, size: 9 }, { diskMap, unmatched: {} }), null)
  assert.equal(rememberedAnswer({ path: '/t/a - 01.mkv', mtime: 5, size: 10 }, { diskMap, unmatched: {} }), null)
  assert.equal(rememberedAnswer({ path: '/t/new.mkv', mtime: 1, size: 1 }, { diskMap, unmatched: {} }), null)
  // The viewer's Rescan does not ask again about a matched file.
  assert.equal(rememberedAnswer({ path: '/t/a - 01.mkv', mtime: 5, size: 9 }, { diskMap, unmatched: {}, force: true }), 'matched')
})
// Owner 2026-11-11: "doing anything as final is scary". A match made while AniList could not be asked is a guess from the shows the
// app already holds; it was kept for good, and no scan or Rescan ever asked again.
ok('scan memory: a match made while AniList could not be asked is looked up again when it can be, and on Rescan', () => {
  const diskMap = { '/t/guess - 01.mkv': { mediaId: 7, episode: 1, mtime: 5, size: 9, unsure: true }, '/t/sure - 01.mkv': { mediaId: 8, episode: 1, mtime: 5, size: 9 } }
  const guess = { path: '/t/guess - 01.mkv', mtime: 5, size: 9 }
  const sure = { path: '/t/sure - 01.mkv', mtime: 5, size: 9 }
  assert.equal(rememberedAnswer(guess, { diskMap, unmatched: {} }), 'matched', 'still offline: the guess stands, nothing is asked')
  assert.equal(rememberedAnswer(guess, { diskMap, unmatched: {}, certain: false }), 'matched')
  assert.equal(rememberedAnswer(guess, { diskMap, unmatched: {}, certain: true }), null, 'AniList can be asked: the guess is looked up')
  assert.equal(rememberedAnswer(guess, { diskMap, unmatched: {}, force: true }), null, 'Rescan looks it up')
  assert.equal(rememberedAnswer(sure, { diskMap, unmatched: {}, certain: true }), 'matched', 'a match AniList gave is not asked about again')
  assert.equal(rememberedAnswer(sure, { diskMap, unmatched: {}, force: true }), 'matched')
})
// Owner 2026-11-12, about a file AniList itself matched to the wrong show (the same lookup gives the same answer, so no scan and
// no Rescan could correct it): "so what about it should we do something as according to the mission and goals of this app".
// The viewer says which show the file is ("Wrong show…"), and can take that back ("Match automatically again").
ok('wrong show: the viewer\'s match stands through every scan and Rescan, and against any automatic match of the same file', () => {
  const start = { 'D:/Anime/Pack/Show - 01.mkv': { mediaId: 7, episode: 1, mtime: 5, size: 9 }, 'D:/Anime/Pack/Show - 02.mkv': { mediaId: 7, episode: 2, mtime: 6, size: 9 } }
  const first = 'D:/Anime/Pack/Show - 01.mkv'
  const file = { path: first, mtime: 5, size: 9 }
  const { next, changed } = matchByViewer(start, [first], { mediaId: 99 })
  assert.deepEqual(changed, [first])
  assert.deepEqual(next[first], { mediaId: 99, episode: 1, mtime: 5, size: 9, byViewer: true }, 'the same entry, the chosen show, its own episode number, marked')
  assert.deepEqual(next['D:/Anime/Pack/Show - 02.mkv'], start['D:/Anime/Pack/Show - 02.mkv'], 'the other file is not touched')
  assert.deepEqual(start[first], { mediaId: 7, episode: 1, mtime: 5, size: 9 }, 'the map handed in is not changed')
  // No scan asks about it again: not the next one, not one that can ask AniList, not a Rescan.
  for (const how of [{}, { certain: true }, { force: true }, { certain: true, force: true }]) assert.equal(rememberedAnswer(file, { diskMap: next, unmatched: {}, ...how }), 'matched', JSON.stringify(how))
  // And a match the app makes by itself for the same file (a finished download's own, a lookup) does not replace it.
  const pushed = mergeDiskEntries(next, [{ path: first, mediaId: 7, episode: 1, mtime: 5, size: 9 }])
  assert.equal(pushed.changed, false)
  assert.equal(pushed.next[first].mediaId, 99)
  // The episode number can be corrected with the show, for one file.
  assert.deepEqual(matchByViewer(start, [first], { mediaId: 99, episode: 12 }).next[first], { mediaId: 99, episode: 12, mtime: 5, size: 9, byViewer: true })
  // Nothing to do: a file the map does not hold, no show, the same choice twice.
  assert.deepEqual(matchByViewer(start, ['D:/Anime/none.mkv'], { mediaId: 99 }).changed, [])
  assert.deepEqual(matchByViewer(start, [first], { mediaId: 0 }).changed, [])
  assert.deepEqual(matchByViewer(next, [first], { mediaId: 99 }).changed, [])
})
ok('wrong show: a file that changed is a new file and is matched automatically again', () => {
  const first = 'D:/Anime/Pack/Show - 01.mkv'
  const map = matchByViewer({ [first]: { mediaId: 7, episode: 1, mtime: 5, size: 9 } }, [first], { mediaId: 99 }).next
  assert.equal(rememberedAnswer({ path: first, mtime: 6, size: 9 }, { diskMap: map, unmatched: {} }), null, 'another change time: looked up')
  assert.equal(rememberedAnswer({ path: first, mtime: 5, size: 10 }, { diskMap: map, unmatched: {} }), null, 'another size: looked up')
  const replaced = mergeDiskEntries(map, [{ path: first, mediaId: 7, episode: 1, mtime: 6, size: 9 }])
  assert.deepEqual(replaced.next[first], { mediaId: 7, episode: 1, mtime: 6, size: 9 }, 'and its new match is stored without the mark')
})
ok('wrong show: "Match automatically again" takes the mark off and has the next scan that can ask look the file up', () => {
  const first = 'D:/Anime/Pack/Show - 01.mkv'
  const other = 'D:/Anime/Pack/Show - 02.mkv'
  const chosen = matchByViewer({ [first]: { mediaId: 7, episode: 1, mtime: 5, size: 9 }, [other]: { mediaId: 7, episode: 2, mtime: 6, size: 9 } }, [first], { mediaId: 99 }).next
  const { next, changed } = matchAutomaticallyAgain(chosen, [first, other])
  assert.deepEqual(changed, [first], 'only a file the viewer matched is touched')
  assert.deepEqual(next[first], { mediaId: 99, episode: 1, mtime: 5, size: 9, unsure: true }, 'it stays where the viewer put it until it is looked up')
  const file = { path: first, mtime: 5, size: 9 }
  assert.equal(rememberedAnswer(file, { diskMap: next, unmatched: {} }), 'matched', 'offline: nothing is asked yet')
  assert.equal(rememberedAnswer(file, { diskMap: next, unmatched: {}, certain: true }), null, 'AniList can be asked: it is looked up')
  assert.equal(rememberedAnswer(file, { diskMap: next, unmatched: {}, force: true }), null, 'a Rescan looks it up')
  // The lookup answers: stored as any automatic match.
  assert.deepEqual(mergeDiskEntries(next, [{ path: first, mediaId: 7, episode: 1, mtime: 5, size: 9 }]).next[first], { mediaId: 7, episode: 1, mtime: 5, size: 9 })
})
ok('wrong show: the folder checkbox offers the other files of the same folder matched to the same show, and no others', () => {
  const map = {
    'D:/Anime/Pack/Show - 01.mkv': { mediaId: 7, episode: 1, mtime: 1, size: 1 },
    'D:/Anime/Pack/Show - 02.mkv': { mediaId: 7, episode: 2, mtime: 1, size: 1 },
    'D:/Anime/Pack/Show - 03.mkv': { mediaId: 7, episode: 3, mtime: 1, size: 1, byViewer: true },
    'D:/Anime/Pack/Other - 01.mkv': { mediaId: 8, episode: 1, mtime: 1, size: 1 },
    'D:/Anime/Pack/Extras/Show - NCOP.mkv': { mediaId: 7, episode: 1, mtime: 1, size: 1 },
    'D:/Anime/Elsewhere/Show - 04.mkv': { mediaId: 7, episode: 4, mtime: 1, size: 1 },
    'C:\\Videos\\Pack\\Show - 05.mkv': { mediaId: 7, episode: 5, mtime: 1, size: 1 },
    'C:\\Videos\\Pack\\Show - 06.mkv': { mediaId: 7, episode: 6, mtime: 1, size: 1 }
  }
  assert.deepEqual(sameFolderSameShow(map, 'D:/Anime/Pack/Show - 01.mkv'), ['D:/Anime/Pack/Show - 02.mkv'], 'not another show, not a subfolder, not another folder, not one the viewer matched')
  assert.deepEqual(sameFolderSameShow(map, 'C:\\Videos\\Pack\\Show - 05.mkv'), ['C:\\Videos\\Pack\\Show - 06.mkv'], 'Windows paths too')
  assert.deepEqual(sameFolderSameShow(map, 'D:/Anime/none.mkv'), [])
  // Moved together: each file keeps its own episode number.
  const all = ['D:/Anime/Pack/Show - 01.mkv', ...sameFolderSameShow(map, 'D:/Anime/Pack/Show - 01.mkv')]
  const moved = matchByViewer(map, all, { mediaId: 99 }).next
  assert.deepEqual(all.map((path) => [moved[path].mediaId, moved[path].episode]), [[99, 1], [99, 2]])
  assert.equal(groupFilesByMedia(moved).get(99).length, 2, 'the Library lists them under the chosen show')
  // Every file the viewer matched can be listed without a row to click (a show on none of their lists has no row), and given back.
  assert.deepEqual(viewerMatches(moved).map((match) => [match.path.slice(-12), match.mediaId, match.episode]), [['how - 01.mkv', 99, 1], ['how - 02.mkv', 99, 2], ['how - 03.mkv', 7, 3]])
  assert.deepEqual(viewerMatches(matchAutomaticallyAgain(moved, viewerMatches(moved).map((match) => match.path)).next), [])
  assert.deepEqual(viewerMatches({}), [])
})
ok('disk map: a guess is stored as one, and an answer from AniList takes the mark off', () => {
  const first = mergeDiskEntries({}, [{ path: '/t/guess - 01.mkv', mediaId: 7, episode: 1, mtime: 5, size: 9, unsure: true }])
  assert.equal(first.next['/t/guess - 01.mkv'].unsure, true)
  const again = mergeDiskEntries(first.next, [{ path: '/t/guess - 01.mkv', mediaId: 7, episode: 1, mtime: 5, size: 9 }])
  assert.equal(again.changed, true, 'the same match, now from AniList, is saved as certain')
  assert.equal('unsure' in again.next['/t/guess - 01.mkv'], false)
  assert.equal(mergeDiskEntries(again.next, [{ path: '/t/guess - 01.mkv', mediaId: 7, episode: 1, mtime: 5, size: 9 }]).changed, false)
})
ok('scan memory: a file that matched nothing is not looked up again while unchanged, for a week; Rescan asks again', () => {
  const now = 1_000_000_000_000
  const unmatched = { '/t/home video.mkv': { mtime: 5, size: 9, at: now - 1000 } }
  const file = { path: '/t/home video.mkv', mtime: 5, size: 9 }
  assert.equal(rememberedAnswer(file, { diskMap: {}, unmatched, now }), 'unmatched')
  assert.equal(rememberedAnswer({ ...file, size: 10 }, { diskMap: {}, unmatched, now }), null, 'a changed file is looked up')
  assert.equal(rememberedAnswer(file, { diskMap: {}, unmatched, now: now + UNMATCHED_KEEP_MS }), null, 'after a week it is looked up again')
  assert.equal(rememberedAnswer(file, { diskMap: {}, unmatched, now, force: true }), null, 'Rescan asks again')
})
ok('scan memory: after a scan the new no-match files are added, matched and deleted ones dropped, other folders kept', () => {
  const stored = { '/t/gone.mkv': { mtime: 1, size: 1, at: 5 }, '/t/now matched.mkv': { mtime: 1, size: 1, at: 5 }, '/t/still.mkv': { mtime: 1, size: 1, at: 5 }, '/other/x.mkv': { mtime: 1, size: 1, at: 5 } }
  const next = nextUnmatched(stored, { add: [{ path: '/t/new.mkv', mtime: 2, size: 3 }], matched: ['/t/now matched.mkv'], seenPaths: new Set(['/t/still.mkv', '/t/now matched.mkv', '/t/new.mkv']), walked: (p) => p.startsWith('/t/'), now: 99 })
  assert.deepEqual(next, { '/t/still.mkv': { mtime: 1, size: 1, at: 5 }, '/other/x.mkv': { mtime: 1, size: 1, at: 5 }, '/t/new.mkv': { mtime: 2, size: 3, at: 99 } })
})

// A delete also tells automatic downloads not to fetch the episode back: the message says so, with the way back (HB10).
{
  const { deletedDescription, notAgainLine } = await import('./deletedWords.js')
  assert.equal(notAgainLine(0), '')
  assert.equal(notAgainLine(1), 'Shiro will not download this episode again by itself. Download it yourself if you want it back.')
  assert.equal(notAgainLine(3), 'Shiro will not download these episodes again by itself. Download them yourself if you want them back.')
  assert.equal(deletedDescription({ label: 'episode 3', episodes: 1 }), 'Episode 3. Shiro will not download this episode again by itself. Download it yourself if you want it back.')
  assert.equal(deletedDescription({ label: 'episode 3', episodes: 0 }), 'episode 3', 'nothing marked: as before')
  assert.equal(deletedDescription({ files: 2, episodes: 0 }), '2 files')
  assert.equal(deletedDescription({ files: 1, episodes: 2 }), '1 file. Shiro will not download these episodes again by itself. Download them yourself if you want them back.')
  assert.equal(deletedDescription({}), undefined)
  passed++
}

// 11.26: scan skips immediate AniList lookups when lookupUncertain() is already true, scanLibraryOnOpen schedules
// the 2-minute folderWatch retry on noAnswer > 0, and hand-queued torrents resolve delivery / trigger post-download scan.
ok('11.26: uncertain scan defers lookup and open/post-download scans wire folderWatch retry', () => {
  const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const scanSrc = read('./scan.js')
  const indexSrc = read('./index.js')
  const releaseSrc = read('../../modals/torrent/components/ReleaseSearch.svelte')
  const torrentSrc = read('../torrent.js')
  assert.match(scanSrc, /let uncertain = lookupUncertain\(\)[\s\S]*if \(uncertain\) \{ noAnswer\+\+; unmatched\+\+; continue \}[\s\S]*AnimeResolver\.resolveFileAnime/, 'scan skips immediate network call when lookupUncertain() is already true')
  assert.match(indexSrc, /libraryWatch = startLibraryWatch\(/, 'initLibrary retains the folderWatch handle')
  assert.match(indexSrc, /if \(noAnswer > 0\) libraryWatch\?\.scheduleAgain\?\.\(\{ reset: true \}\)/, 'scanLibraryOnOpen wires noAnswer > 0 to folderWatch.scheduleAgain')
  assert.match(releaseSrc, /served = await handQueueDelivery\(result\)/, 'ReleaseSearch queue resolves missing delivery from served answer / pick')
  assert.match(torrentSrc, /notifyDownloadFinished/, 'torrent completion triggers quiet library scan')
})

{
  const {
    isIgnoredMediaDirName,
    isIgnoredMediaPath,
    showProbeFromPath,
    parseAudioTrackMeta,
    audioFileProbeName,
    extractEpisodeHint
  } = await import('./mediaServerLayout.js')

  ok('mediaServerLayout: ignores _misc and Extras without ignoring .anime root', () => {
    assert.equal(isIgnoredMediaDirName('_misc'), true)
    assert.equal(isIgnoredMediaDirName('Extras'), true)
    assert.equal(isIgnoredMediaDirName('.anime'), false)
    assert.equal(isIgnoredMediaPath('D:\\.anime\\_misc\\screenshots\\a.png', 'D:\\.anime'), true)
    assert.equal(isIgnoredMediaPath('D:\\.anime\\Fate kaleid\\Extras\\NCOP.mkv', 'D:\\.anime'), true)
    assert.equal(isIgnoredMediaPath('D:\\.anime\\Odd Taxi\\Season 01\\ep02.mkv', 'D:\\.anime'), false)
  })

  ok('mediaServerLayout: resolves grandparent show folder past Season XX / Specials', () => {
    assert.deepEqual(
      showProbeFromPath('D:\\.anime\\Cyberpunk Edgerunners\\Season 02\\S02E02.mkv'),
      { showFolder: 'Cyberpunk Edgerunners', season: 2, probeName: 'Cyberpunk Edgerunners S02 - 01.mkv' }
    )
    assert.deepEqual(
      showProbeFromPath('D:\\.anime\\My Gift Lvl 9999 Unlimited Gacha\\Season 01\\My Gift Lvl 9999 Unlimited Gacha - S01E01 - Zdrada i odsiecz [VPL].pol.m4a'),
      { showFolder: 'My Gift Lvl 9999 Unlimited Gacha', season: 1, probeName: 'My Gift Lvl 9999 Unlimited Gacha - 01.mkv' }
    )
    assert.deepEqual(
      showProbeFromPath('D:\\.anime\\Flat Show\\03.mkv'),
      { showFolder: 'Flat Show', season: null, probeName: 'Flat Show - 01.mkv' }
    )
  })

  ok('mediaServerLayout: parses sidecar audio language, group, episode, and probe name', () => {
    const meta = parseAudioTrackMeta('My Gift Lvl 9999 Unlimited Gacha - S01E01 - Zdrada i odsiecz [VPL].pol.m4a')
    assert.equal(meta.language, 'pol')
    assert.equal(meta.languageLabel, 'Polish')
    assert.equal(meta.group, 'VPL')
    assert.equal(meta.season, 1)
    assert.equal(meta.episode, 1)
    assert.equal(meta.label, 'Polish · VPL')
    assert.equal(
      audioFileProbeName('My Gift Lvl 9999 Unlimited Gacha - S01E01 - Zdrada i odsiecz [VPL].pol.m4a'),
      'My Gift Lvl 9999 Unlimited Gacha - S01E01 - Zdrada i odsiecz [VPL].mkv'
    )
    const jellyfinMeta = parseAudioTrackMeta('[EMBER] My Gift Lvl 9999 Unlimited Gacha - S01E01 [1080p HEVC].VPL.pol.m4a')
    assert.equal(jellyfinMeta.language, 'pol')
    assert.equal(jellyfinMeta.group, 'VPL')
    assert.equal(jellyfinMeta.label, 'Polish · VPL')
    assert.deepEqual(extractEpisodeHint('[ASW] Deep Insanity - S01E04v2 [1080p].mkv'), { season: 1, episode: 4 })
  })
}

{
  // Every episode asked for goes to the paired PC, one at a time; what was not sent is said.
  const { sendEpisodesToPc, sentToPcLine } = await import('./sendToPc.js')
  let running = 0
  const asked = []
  const all = await sendEpisodesToPc({
    startEp: 3,
    endEp: 102,
    send: async (ep) => {
      assert.equal(++running, 1, 'one at a time')
      await null
      running--
      asked.push(ep)
      return { ok: ep !== 50 }
    },
    connected: () => false
  })
  assert.deepEqual([all, asked.length, asked.at(-1)], [{ queued: 99, failed: 1, left: 0 }, 100, 102])
  let sends = 0
  const gone = await sendEpisodesToPc({ startEp: 1, endEp: 100, send: async (ep) => { sends++; if (ep > 10) throw new Error('gone'); return { ok: true } }, connected: () => false })
  assert.deepEqual([gone, sends], [{ queued: 10, failed: 3, left: 87 }, 13], 'a PC that is gone is not waited for a hundred times')
  assert.equal(sentToPcLine(gone, 'Shiro PC'), 'Queued 10 episodes on Shiro PC. 3 episodes could not be queued. 87 episodes not sent, because Shiro PC stopped answering.')
  const none = await sendEpisodesToPc({ startEp: 1, endEp: 5, send: async () => ({ ok: false }) })
  assert.deepEqual(none, { queued: 0, failed: 5, left: 0 }, 'a PC that answers is asked about each')
}

// Home's cards (seasonal/missed.js) go on with the same episode as the Library and the details page.
{
  const { register } = await import('node:module')
  const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
  const stubs = {
    '@/modules/anime/anime.js': stub('export const lastAired = () => undefined, nextAiring = () => undefined, airingAt = () => null; export const hasZeroEpisode = (media) => media.id === 20657 ? Promise.resolve([{}]) : media.id === 3 ? new Promise(() => {}) : Promise.resolve(null)'),
    '@/modules/anime/nextEpisode.js': new URL('../anime/nextEpisode.js', import.meta.url).href,
    '@/modules/anime/chineseFilter.js': stub('export const shouldHideChineseAnime = () => false'),
    '@/modules/settings.js': stub('export const settings = { value: {} }'),
    '@/modules/anime/animeprogress.js': stub('export const getAnimeProgress = () => null'),
    '@/modules/cache.js': stub('export const caches = {}; export const cache = { getEntry: () => [], getMedia: () => ({}) }'),
    './listTargets.js': stub('export const getSeasonalListEntries = async () => [20657, 2, 3].map((id) => ({ media: { id, status: "FINISHED", episodes: 13 }, progress: 5 }))'),
    './weekSchedule.js': stub('export const collectScheduleEntries = async () => [], startOfLocalDay = (d) => new Date(d), addLocalDays = (d) => d'),
    '@/modules/providers/anilist/anilist.js': stub('export const anilistClient = {}, currentSeason = "FALL", currentYear = 2026'),
    '@/modules/library/filterSort.js': new URL('./filterSort.js', import.meta.url).href,
    '@/modules/providers/helper.js': stub('export default { hasList: () => true }')
  }
  register(stub(`const stubs = ${JSON.stringify(stubs)}
export const resolve = (specifier, context, next) => (stubs[specifier] ? { shortCircuit: true, url: stubs[specifier] } : next(specifier, context))`))
  const { buildSeasonalHomeCards } = await import('../seasonal/missed.js')
  const { catchUp } = await buildSeasonalHomeCards()
  const next = Object.fromEntries(catchUp.map((card) => [card.media.id, card.nextEpisode]))
  // Show 3's lookup never answers: Home does not wait for it longer than two seconds.
  assert.deepEqual(next, { 2: 6, 3: 6, 20657: 5 })
}

if (!process.exitCode) console.log(`\n${passed} passed`)
