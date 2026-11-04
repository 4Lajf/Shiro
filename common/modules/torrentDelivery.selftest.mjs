// Delivery file selection (torrentDelivery.js, port audit 6 N8): an AutoGrab stage downloads the files the index server's walk proved
// (`answer.selectedFiles` as `source: 'index'` hints) and only those may become the target's episode; a release queued by hand
// (owner rule D5) narrows a pack by its file names, an OVA / Special entry extracting the extra. No finder module is read.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { manualDeliveryOpts, callerSetDeliveryOpts, normalizeFileIndexHints, servedFileIndexHints, intentFileSelection, servedTargetFileMappings,
  normalizeSeasonalTargetReference } from './torrentDelivery.js'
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

console.log('torrentDelivery selftest: ok')
