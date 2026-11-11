// Delivery file selection (torrentDelivery.js): an AutoGrab stage downloads the files the index server's walk proved
// (`answer.selectedFiles` as `source: 'index'` hints) and only those may become the target's episode; a release queued by hand
// narrows a pack by its file names, an OVA / Special entry extracting the extra. No finder module is read.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  manualDeliveryOpts, callerSetDeliveryOpts, normalizeFileIndexHints, servedFileIndexHints, intentFileSelection, servedTargetFileMappings,
  normalizeSeasonalTargetReference, rowDeliveryStage, servedPlaybackFile, storedDeliveryIntent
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

// 4. The delivery path reads no finder module (owner 2026-11-03 "Finder only in the API").
for (const rel of ['./torrentDelivery.js', '../../client/core/webtorrent.js', './seasonal/grab/enqueue.js']) {
  const src = readFileSync(new URL(rel, import.meta.url), 'utf8')
  assert.doesNotMatch(src, /deliveryPlan\.js|benchmarkVerifier\.js|catalogReference\.js|episodeMapping\.js/, `${rel} imports no finder module`)
}

// 5. A release queued or played by hand from the search modal: its /rank row's `delivery` is passed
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
  assert.ok(!('targetMediaId' in got.opts) && !('targetEpisode' in got.opts), 'a hand stage never claims a file for a target')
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
  // The modal hands them to add/stage, and keeps the row's delivery.
  const results = readFileSync(new URL('../modals/torrent/components/ReleaseSearch.svelte', import.meta.url), 'utf8')
  // (What they are handed is the clicked release's checked .torrent or magnet, no longer the row's link as listed: clickedRow.js,
  // scripts/clicked-row-selftest.mjs. The proven files and the row's delivery go with it as before.)
  assert.match(results, /const asked = \{ media: search\?\.media, episode: search\?\.episode \}\r?\n(?:[^\n]*\r?\n){3,4}\s*stage\(payload\.id, asked, result\.hash, undefined, served\?\.episodes, served\?\.opts\)/)
  assert.match(results, /const asked = \{ media: search\?\.media, episode: search\?\.episode, listed: true, \.\.\.\(served\?\.paths\.length \? \{ servedFiles: served\.paths \} : \{\}\), \.\.\.\(served \? \{ delivery: served \} : \{\}\) \}/)
  assert.match(results, /add\(bytes \? bytesToBase64\(payload\.id\) : payload\.id, asked, result\.hash, undefined, bytes\)/)
  assert.match(readFileSync(new URL('./seasonal/grab/rankedModal.js', import.meta.url), 'utf8'), /delivery: row\?\.delivery && typeof row\.delivery === 'object' \? row\.delivery : null/)
  assert.match(readFileSync(new URL('../components/MediaHandler.svelte', import.meta.url), 'utf8'), /servedPlaybackFile\(videoFiles, servedPin\)/)
}

// What the torrent cache stores: no live proof binding, no true/false (its format has neither, and false logged a corruption warning).
{
  const plain = storedDeliveryIntent({ wantedEpisodes: [3], extrasTarget: false, targetMediaId: 7, targetEpisode: 3, _seasonalProofBinding: { sessionId: 'a', runId: 'b' } })
  assert.deepEqual(plain, { wantedEpisodes: [3], targetMediaId: 7, targetEpisode: 3 })
  assert.equal(!!plain.extrasTarget, false, 'read back as not extras')
  const extra = storedDeliveryIntent({ wantedEpisodes: [1], extrasTarget: true, extrasKind: 'ova' })
  assert.deepEqual(extra, { wantedEpisodes: [1], extrasKind: 'ova', extrasTarget: 1 })
  assert.equal(!!extra.extrasTarget, true, 'read back as extras')
  assert.match(readFileSync(new URL('../../client/core/webtorrent.js', import.meta.url), 'utf8'), /_seasonalDeliveryIntents\)\.map\(storedDeliveryIntent\)/)
}

console.log('torrentDelivery selftest: ok')
