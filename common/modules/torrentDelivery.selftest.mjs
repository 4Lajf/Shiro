// Delivery file selection (torrentDelivery.js): an AutoGrab stage downloads the files the index server's walk proved
// (`answer.selectedFiles` as `source: 'index'` hints) and only those may become the target's episode; a release queued by hand
// narrows a pack by its file names, an OVA / Special entry extracting the extra.
import assert from 'node:assert/strict'
import {
  manualDeliveryOpts, callerSetDeliveryOpts, normalizeFileIndexHints, servedFileIndexHints, intentFileSelection, servedTargetFileMappings,
  normalizeSeasonalTargetReference, rowDeliveryStage, handQueueTorrentDelivery, servedPlaybackFile, storedDeliveryIntent
} from './torrentDelivery.js'
import { stagedEpisodeList } from './torrentEpisodes.js'

const tv = { id: 100, format: 'TV', episodes: 12, title: { romaji: 'Kumo no Mukou', english: 'Beyond the Clouds', userPreferred: 'Kumo no Mukou' }, synonyms: [], relations: { edges: [] } }
const ova = { id: 101, format: 'OVA', episodes: 1, title: { romaji: 'Kumo no Mukou OVA', english: 'Beyond the Clouds OVA', userPreferred: 'Kumo no Mukou OVA' }, synonyms: [],
  relations: { edges: [{ relationType: 'PARENT', node: { id: 100, type: 'ANIME', format: 'TV', episodes: 12, title: tv.title, synonyms: [] } }] } }
const special = { ...ova, id: 102, format: 'SPECIAL', title: { romaji: 'Kumo no Mukou Specials', userPreferred: 'Kumo no Mukou Specials' } }
const shortOna = { ...ova, id: 103, format: 'ONA', episodes: 1, title: { romaji: 'Kumo no Mukou Mini', userPreferred: 'Kumo no Mukou Mini' } }
const seriesOna = { ...tv, id: 104, format: 'ONA', episodes: 12, title: { romaji: 'Hoshi no Tabi', userPreferred: 'Hoshi no Tabi' }, relations: { edges: [] } }
const season2 = { ...tv, id: 105, title: { romaji: 'Kumo no Mukou Season 2', english: 'Beyond the Clouds Season 2', userPreferred: 'Kumo no Mukou Season 2' } }

// 1. A hand-queued release: the extras and season hints from the media alone.
const ovaOpts = manualDeliveryOpts({ media: ova, episode: 1 })
assert.deepEqual(ovaOpts, { extrasTarget: true, extrasKind: 'ova' }, 'an OVA entry stages as an extras target, never with a target reference')
assert.deepEqual(manualDeliveryOpts({ media: special, episode: 1 }), { extrasTarget: true, extrasKind: 'special' }, 'a SPECIAL entry too')
assert.deepEqual(manualDeliveryOpts({ media: shortOna, episode: 1 }), { extrasTarget: true, extrasKind: 'mini' }, 'a one-episode ONA is an extra')
assert.equal(manualDeliveryOpts({ media: seriesOna, episode: 3 }), undefined, 'a multi-episode ONA series is not an extra: nothing derived')
assert.equal(manualDeliveryOpts({ media: tv, episode: 3 }), undefined, 'a plain TV entry with no season: nothing derived')
assert.deepEqual(manualDeliveryOpts({ media: season2, episode: 3 }), { seasonHint: 2 }, 'a title-declared season is the season veto')
assert.equal(manualDeliveryOpts({ media: { id: 1 } }), undefined, 'no format, nothing to go by')
assert.equal(manualDeliveryOpts(null), undefined)
const autoGrab = { targetMediaId: 101, targetEpisode: 1 }
assert.equal(manualDeliveryOpts({ media: ova, episode: 1 }, autoGrab), autoGrab, 'a caller that decided (AutoGrab) is never second-guessed')
assert.equal(callerSetDeliveryOpts(autoGrab), true)
assert.equal(callerSetDeliveryOpts({ extrasTarget: false }), true, 'an explicit "not an extra" is a decision too')
assert.equal(callerSetDeliveryOpts({}), false)

const pack = {
  name: '[Grp] Kumo no Mukou (BD 1080p) + OVA',
  files: [
    { path: 'Kumo no Mukou/[Grp] Kumo no Mukou - 01 [1080p].mkv', length: 1e9 },
    { path: 'Kumo no Mukou/[Grp] Kumo no Mukou - 02 [1080p].mkv', length: 1e9 },
    { path: 'Kumo no Mukou/[Grp] Kumo no Mukou - 03 [1080p].mkv', length: 1e9 },
    { path: 'Kumo no Mukou/OVA/[Grp] Kumo no Mukou - OVA 01 [1080p].mkv', length: 1e9 },
    { path: 'Kumo no Mukou/Fonts/a.ttf', length: 1e3 }
  ]
}
const intentFor = (search, opts) => ({ wantedEpisodes: stagedEpisodeList(undefined, search.episode), extrasTarget: !!opts?.extrasTarget, extrasKind: opts?.extrasKind || null,
  ...(opts?.seasonHint ? { seasonHint: opts.seasonHint } : {}), ...(opts?.fileIndexHints ? { fileIndexHints: opts.fileIndexHints } : {}), ...(opts?.targetMediaId ? opts : {}) })
const pathsOf = (selection) => selection.selectedFileIndexes.map((index) => pack.files[index].path.split('/').at(-1))
assert.deepEqual(pathsOf(intentFileSelection(pack.files, intentFor({ media: ova, episode: 1 }, undefined))), ['[Grp] Kumo no Mukou - 01 [1080p].mkv'],
  'without hints the OVA queue took TV episode 1 (the audited defect)')
assert.deepEqual(pathsOf(intentFileSelection(pack.files, intentFor({ media: ova, episode: 1 }, ovaOpts))), ['[Grp] Kumo no Mukou - OVA 01 [1080p].mkv'],
  'with the derived hints the OVA queue takes the OVA')
assert.deepEqual(pathsOf(intentFileSelection(pack.files, intentFor({ media: tv, episode: 2 }, manualDeliveryOpts({ media: tv, episode: 2 })))), ['[Grp] Kumo no Mukou - 02 [1080p].mkv'])

// 2. AutoGrab: the server's proven files, as served, are the selection; a hint the manifest contradicts sets all hints aside.
const servedOva = servedFileIndexHints([{ index: 3, path: 'Kumo no Mukou/OVA/[Grp] Kumo no Mukou - OVA 01 [1080p].mkv' }])
assert.deepEqual(servedOva, [{ index: 3, path: 'Kumo no Mukou/OVA/[Grp] Kumo no Mukou - OVA 01 [1080p].mkv', source: 'index' }])
const staged = { wantedEpisodes: [1], targetMediaId: 101, targetEpisode: 1, fileIndexHints: servedOva }
const sel = intentFileSelection(pack.files, staged)
assert.deepEqual([sel.selectedFileIndexes, sel.usedFileIndexHint, sel.fileIndexHintStatus], [[3], true, 'used'], 'the served file, though the name says episode 1 of the TV run too')
assert.deepEqual(servedTargetFileMappings(pack.files, [staged], [3]), [{ fileIndex: 3, targetMediaId: 101, targetEpisode: 1 }], 'and only it becomes the target\'s episode')
assert.deepEqual(servedTargetFileMappings(pack.files, [staged], [0]), [], 'a served file the worker did not select claims nothing')
const moved = { ...staged, fileIndexHints: servedFileIndexHints([{ index: 3, path: 'Other/[Grp] Kumo no Mukou - OVA 01 [1080p].mkv' }]) }
assert.equal(intentFileSelection(pack.files, moved).fileIndexHintStatus, 'path_mismatch', 'a path the manifest does not hold at that index is not the served file')
assert.deepEqual(servedTargetFileMappings(pack.files, [moved], [0, 1, 2, 3]), [], 'a contradicted hint claims nothing; the name-read selection never does')
assert.deepEqual(intentFileSelection(pack.files, { ...staged, fileIndexHints: servedFileIndexHints([{ index: 4, path: 'Kumo no Mukou/Fonts/a.ttf' }]) }).fileIndexHintStatus, 'path_mismatch',
  'a hint naming no video is set aside')
assert.deepEqual(servedTargetFileMappings(pack.files, [{ wantedEpisodes: [1], fileIndexHints: servedOva }], [3]), [], 'no target named: nothing claimed')
// Two served videos: the one whose name states the target's episode.
const two = { wantedEpisodes: [2], targetMediaId: 100, targetEpisode: 2, fileIndexHints: servedFileIndexHints([{ index: 1, path: pack.files[1].path }, { index: 2, path: pack.files[2].path }]) }
assert.deepEqual(servedTargetFileMappings(pack.files, [two], [1, 2]), [{ fileIndex: 1, targetMediaId: 100, targetEpisode: 2 }])

// 3. Hints: only the server's, as objects; a bare number or another source never selects a file.
assert.deepEqual(normalizeFileIndexHints([3, { index: 3, source: 'torrentio', path: 'x' }, { index: -1, source: 'index' }, { index: '', source: 'index' }, { index: 2, source: 'index' }, { index: 2, source: 'INDEX' }]),
  [{ index: 2, path: '', source: 'index' }])
assert.deepEqual(normalizeSeasonalTargetReference({ targetMediaId: 5, targetEpisode: 0 }), { targetMediaId: 5, targetEpisode: 0 })
assert.equal(normalizeSeasonalTargetReference({ targetMediaId: 5 }), null)

// 4. A release queued or played by hand from the search modal: its /rank row's `delivery` is passed
//    on as AutoGrab's served take passes it, the proven files as `source: 'index'` hints; never a target reference.
{
  const delivery = {
    verdict: 'proven',
    selectedFiles: [{ index: 4, path: 'Pack/[G] Show - 05.mkv' }],
    wholePackFallback: false,
    deliveryPlan: null,
    wantedEpisodes: [5],
    fileIndexHints: [],
    seasonHint: 2,
    extrasTarget: false,
    extrasKind: null
  }
  const got = rowDeliveryStage(delivery)
  assert.deepEqual(got, { episodes: [5], opts: { fileIndexHints: [{ index: 4, path: 'Pack/[G] Show - 05.mkv', source: 'index' }], seasonHint: 2 }, paths: ['Pack/[G] Show - 05.mkv'] })
  assert.equal(callerSetDeliveryOpts(got.opts), true, 'stage() keeps them as given (no name-derived hints over them)')
  assert.ok(!('targetMediaId' in got.opts) && !('targetEpisode' in got.opts), 'with no window named, a hand stage claims no file for a target')
  // Picked in an episode's window: the row's proven file is the server's statement for that show and episode, and the stage names them.
  const inWindow = rowDeliveryStage(delivery, { mediaId: 77, episode: 5 })
  assert.deepEqual(inWindow.opts, { fileIndexHints: [{ index: 4, path: 'Pack/[G] Show - 05.mkv', source: 'index' }], targetMediaId: 77, targetEpisode: 5, seasonHint: 2 })
  assert.deepEqual([inWindow.episodes, inWindow.paths], [got.episodes, got.paths], 'nothing else changes')
  // A proven file that holds several episodes (the server's `joined`, the file's own numbering): its span in catalogue episodes.
  const joined = rowDeliveryStage({ selectedFiles: [{ index: 1, path: 'Pack/Show - 02.mkv', joined: { lo: 31, hi: 35, episode: 33, place: 3, episodes: 5 } }], wantedEpisodes: [33] }, { mediaId: 77, episode: 13 })
  assert.deepEqual(joined.opts, { fileIndexHints: [{ index: 1, path: 'Pack/Show - 02.mkv', source: 'index', span: { first: 11, last: 15 } }], targetMediaId: 77, targetEpisode: 13 })
  // The row's own hints keep their place and take the span of the same file.
  assert.deepEqual(rowDeliveryStage({ fileIndexHints: [{ index: 1, path: 'Pack/Show - 02.mkv', source: 'index' }], selectedFiles: [{ index: 1, path: 'Pack/Show - 02.mkv', joined: { place: 2, episodes: 5 } }] }, { mediaId: 77, episode: 7 }).opts.fileIndexHints,
    [{ index: 1, path: 'Pack/Show - 02.mkv', source: 'index', span: { first: 6, last: 10 } }])
  // A window with no episode (a whole show), or no show: nothing is named. A row with no proven file: null, as before.
  for (const none of [{ mediaId: 77 }, { episode: 5 }, { mediaId: 0, episode: 5 }, {}, null]) assert.ok(!('targetMediaId' in rowDeliveryStage(delivery, none).opts))
  assert.equal(rowDeliveryStage({ ...delivery, selectedFiles: [] }, { mediaId: 77, episode: 5 }), null, 'no proven file: no claim, whatever the window')
  assert.deepEqual(rowDeliveryStage({ ...delivery, selectedFiles: [], fileIndexHints: [{ index: 1, path: 'a.mkv', source: 'index' }], extrasTarget: true, extrasKind: 'ova' }).opts,
    { fileIndexHints: [{ index: 1, path: 'a.mkv', source: 'index' }], seasonHint: 2, extrasTarget: true, extrasKind: 'ova' })
  for (const none of [null, undefined, {}, { ...delivery, selectedFiles: [] }]) assert.equal(rowDeliveryStage(none), null, 'no proven file: the hand stage as before')
  // Playback pins the one proven file, matched by path (a torrent's paths may carry its root folder); anything ambiguous pins nothing.
  const files = [{ path: 'Root/Pack/[G] Show - 04.mkv' }, { path: 'Root/Pack/[G] Show - 05.mkv' }, { name: 'extra.mkv' }]
  assert.equal(servedPlaybackFile(files, ['Pack/[G] Show - 05.mkv']), files[1])
  assert.equal(servedPlaybackFile(files, [`pack${String.fromCharCode(92)}[g] show - 05.mkv`]), files[1], 'a backslash and case are not identity')
  assert.equal(servedPlaybackFile(files, ['Pack/[G] Show - 05.mkv', 'Pack/[G] Show - 04.mkv']), null, 'two proven files: the episode match decides')
  assert.equal(servedPlaybackFile(files, ['other.mkv']), null)
  assert.equal(servedPlaybackFile(files, null), null)
}

// What the torrent cache stores: no live proof binding, no true/false (its format has neither, and false logged a corruption warning).
{
  const plain = storedDeliveryIntent({ wantedEpisodes: [3], extrasTarget: false, targetMediaId: 7, targetEpisode: 3, _seasonalProofBinding: { sessionId: 'a', runId: 'b' } })
  assert.deepEqual(plain, { wantedEpisodes: [3], targetMediaId: 7, targetEpisode: 3 })
  assert.equal(!!plain.extrasTarget, false, 'read back as not extras')
  const extra = storedDeliveryIntent({ wantedEpisodes: [1], extrasTarget: true, extrasKind: 'ova' })
  assert.deepEqual(extra, { wantedEpisodes: [1], extrasKind: 'ova', extrasTarget: 1 })
  assert.equal(!!extra.extrasTarget, true, 'read back as extras')
  assert.deepEqual(storedDeliveryIntent({ wantedEpisodes: [1], extrasTarget: false, isFilm: true }), { wantedEpisodes: [1], isFilm: 1 })
  assert.deepEqual(storedDeliveryIntent({ wantedEpisodes: [1], isFilm: false }), { wantedEpisodes: [1], isFilm: 0 }, 'known to be none is not the same as not said')
}

// Hand-queued torrent delivery resolution when a served row lacks `result.delivery` (11.26):
// falls back to `/rank`'s `pick` or the episode's served answer for the matching hash, never inventing hints.
{
  const HASH = 'a'.repeat(40)
  const OTHER = 'b'.repeat(40)
  const ownDelivery = { selectedFiles: [{ index: 0, path: 'Show - 05.mkv' }], wantedEpisodes: [5] }
  assert.equal(handQueueTorrentDelivery({ result: { hash: HASH, delivery: ownDelivery }, episode: 5 }), ownDelivery, 'keeps row delivery when present')

  const fromPick = handQueueTorrentDelivery({
    result: { hash: HASH, delivery: null },
    pick: { btih: HASH.toUpperCase(), via: 'shiro', kind: 'torrent', selectedFiles: [{ index: 2, path: 'Pack/Show - 05.mkv' }] },
    episode: 5
  })
  assert.deepEqual(
    rowDeliveryStage(fromPick, { mediaId: 99, episode: 5 })?.opts,
    { fileIndexHints: [{ index: 2, path: 'Pack/Show - 05.mkv', source: 'index' }], targetMediaId: 99, targetEpisode: 5 },
    'resolves delivery from /rank pick when row.delivery is missing'
  )

  const fromAnswer = handQueueTorrentDelivery({
    result: { hash: HASH, delivery: null },
    pick: { btih: OTHER, via: 'shiro', kind: 'torrent', selectedFiles: [{ index: 0, path: 'Other.mkv' }] },
    answer: {
      delivered: { hash: HASH, via: 'torrent' },
      selectedFiles: [{ index: 4, path: 'Pack/Show - 05.mkv' }],
      handoff: { seasonHint: 2 }
    },
    episode: 5
  })
  assert.deepEqual(
    rowDeliveryStage(fromAnswer, { mediaId: 99, episode: 5 })?.opts,
    { fileIndexHints: [{ index: 4, path: 'Pack/Show - 05.mkv', source: 'index' }], targetMediaId: 99, targetEpisode: 5, seasonHint: 2 },
    'falls back to served answer when /rank pick is another hash'
  )

  // Mismatched hash, Usenet pick, or no selectedFiles: returns null (never invents file hints).
  assert.equal(handQueueTorrentDelivery({ result: { hash: HASH }, pick: { btih: OTHER, selectedFiles: [{ index: 0, path: 'x.mkv' }] }, episode: 5 }), null)
  assert.equal(handQueueTorrentDelivery({ result: { hash: HASH }, pick: { btih: HASH, via: 'usenet', selectedFiles: [{ index: 0, path: 'x.mkv' }] }, episode: 5 }), null)
  assert.equal(handQueueTorrentDelivery({ result: { hash: HASH }, pick: { btih: HASH, selectedFiles: [] }, answer: { delivered: { hash: HASH, via: 'torrent' }, selectedFiles: [] }, episode: 5 }), null)
}

console.log('torrentDelivery selftest: ok')
