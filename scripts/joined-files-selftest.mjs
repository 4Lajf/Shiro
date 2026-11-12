// A file that holds several catalogue episodes (common/modules/anime/joinedFile.js): The Disastrous Life of Saiki K. and
// Onipan! put five short catalogue episodes in each file, so catalogue episode 7 is in the file named 02. The server proves that
// file for the episode asked and states what it holds (`joined: { lo, hi, episode, place, episodes }` on the proven file, in
// the file's own numbering; the app makes the catalogue span from the place and the count). Here: a server-shaped
// delivery for each show goes the app's own way (the hand-over's file hints, the message to the engine, the files a target may
// claim, the app's real store of proofs with its storage and download lists stood in for).
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/joined-files-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  '/common/modules/cache.js': stub('const kept = globalThis.__kept; export const caches = { HISTORY: "history" }; export const cache = { getEntry: (_, key) => kept[key], setEntry: (_, key, value) => { kept[key] = value }, getMedia: () => ({ status: "FINISHED" }) }'),
  '/common/modules/torrent.js': stub('const l = globalThis.__lists; export const loadedTorrent = l.loaded, completedTorrents = l.completed, seedingTorrents = l.seeding, stagingTorrents = l.staging; export const stagedTargetMemory = { recall: () => null }')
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
const ONIPAN = 144676
const SAIKI_PACK = 'a'.repeat(40)
const ONIPAN_PACK = 'b'.repeat(40)
const PLAIN_PACK = 'c'.repeat(40)
globalThis.__kept = {}
globalThis.__lists = { loaded: { value: {} }, completed: { value: [{ infoHash: SAIKI_PACK }, { infoHash: ONIPAN_PACK }, { infoHash: PLAIN_PACK }] }, seeding: { value: [] }, staging: { value: [] } }

const { catalogueSpan, provenSpan, spanHolds, proofsAgree, recordSpan, recordHoldsEpisode, provenFileOf, lastEpisodePlaying, keptPastExpiry } = await import('../common/modules/anime/joinedFile.js')
const { pickPlaybackFile } = await import('../common/modules/playbackPick.js')
const { episodeRowsForCard } = await import('../common/modules/torrentEpisodes.js')
const { rowsWithSpans, rowEpisodes, rowLabel, rowSaid, rowEpisodeLabelFor } = await import('../common/modules/torrentEpisodeLabel.js')
const { servedFileIndexHints, normalizeFileIndexHints, servedTargetFileMappings, intentFileSelection, rowDeliveryStage } = await import('../common/modules/torrentDelivery.js')
const { stageMessage } = await import('../common/modules/stageMessage.js')
const { replaceSeasonalFileMappings, getHash, getId, provenFileHash } = await import('../common/modules/anime/animehash.js')

let passed = 0
const ok = (name, fn) => { fn(); passed++; console.log('ok', name) }

ok('a span as the app carries it is two whole numbers, the second higher; one episode is not a span', () => {
  assert.deepEqual(provenSpan({ first: 6, last: 10 }), { first: 6, last: 10 })
  assert.deepEqual(provenSpan({ first: '6', last: '10', more: 1 }), { first: 6, last: 10 })
  for (const bad of [null, undefined, 7, 'x', {}, { first: 6 }, { first: 6, last: 6 }, { first: 10, last: 6 }, { first: 1.5, last: 3 }, { first: -1, last: 3 }]) assert.equal(provenSpan(bad), null)
  assert.equal(spanHolds({ first: 6, last: 10 }, 6), true)
  assert.equal(spanHolds({ first: 6, last: 10 }, 10), true)
  assert.equal(spanHolds({ first: 6, last: 10 }, 11), false)
  assert.equal(spanHolds({ first: 6, last: 10 }, null), false)
  assert.equal(spanHolds(null, 7), false)
})

ok('the server\'s `joined` and the catalogue episode asked give the file\'s span in catalogue episodes', () => {
  // Saiki K., catalogue episode 7: the second of five in its file.
  assert.deepEqual(catalogueSpan({ lo: 6, hi: 10, episode: 7, place: 2, episodes: 5 }, 7), { first: 6, last: 10 })
  // The file's own numbering is not the catalogue's: a file that states 31-35 and was proved for catalogue episode 13, the third
  // inside it, holds catalogue episodes 11 to 15. `lo`, `hi` and `episode` are not read.
  assert.deepEqual(catalogueSpan({ lo: 31, hi: 35, episode: 33, place: 3, episodes: 5 }, 13), { first: 11, last: 15 })
  assert.deepEqual(catalogueSpan({ place: 1, episodes: 2 }, 1), { first: 1, last: 2 })
  assert.deepEqual(catalogueSpan({ place: '5', episodes: '5' }, '10'), { first: 6, last: 10 })
  // Anything else is no span: the file is one episode, as before.
  for (const bad of [null, undefined, 'x', {}, { place: 1 }, { episodes: 5 }, { place: 1, episodes: 1 }, { place: 0, episodes: 5 }, { place: 6, episodes: 5 }, { place: 1.5, episodes: 5 }, { place: 2, episodes: 2.5 }, { lo: 6, hi: 10 }]) assert.equal(catalogueSpan(bad, 7), null)
  for (const asked of [null, undefined, '', 'x', 7.5]) assert.equal(catalogueSpan({ place: 2, episodes: 5 }, asked), null)
  assert.equal(catalogueSpan({ place: 3, episodes: 5 }, 1), null, 'a span that would start before episode 0')
})

// The Saiki K. pack: 24 files, each five catalogue episodes. The server's answer for catalogue episode 7 names the second file,
// with `joined` as the server sends it (src/live/answer-detail.mjs; here the file's numbering is the catalogue's).
const saikiFiles = Array.from({ length: 24 }, (_, i) => ({ path: `[Grp] Saiki Kusuo no Psi Nan/[Grp] Saiki Kusuo no Psi Nan - ${String(i + 1).padStart(2, '0')} [1080p].mkv`, name: `[Grp] Saiki Kusuo no Psi Nan - ${String(i + 1).padStart(2, '0')} [1080p].mkv`, length: 300_000_000 + i }))
const saikiAnswer = (episode) => {
  const at = Math.floor((episode - 1) / 5)
  const lo = at * 5 + 1
  return { asked: episode, wantedEpisodes: [episode], selectedFiles: [{ index: at, path: saikiFiles[at].path, joined: { lo, hi: lo + 4, episode, place: episode - lo + 1, episodes: 5 } }] }
}

ok('Saiki K.: what the file holds travels from the server\'s proven file to the engine', () => {
  const hints = servedFileIndexHints(saikiAnswer(7).selectedFiles, 7)
  assert.deepEqual(hints, [{ index: 1, path: saikiFiles[1].path, source: 'index', span: { first: 6, last: 10 } }])
  // The message that hands the download to the engine keeps it (both systems' bridges use this message).
  const message = stageMessage('magnet:?xt=urn:btih:' + SAIKI_PACK, SAIKI_PACK, undefined, [7], { targetMediaId: SAIKI, targetEpisode: 7, fileIndexHints: hints })
  assert.deepEqual(message.fileIndexHints, hints)
  // The engine reads it again with the same rule.
  assert.deepEqual(normalizeFileIndexHints(message.fileIndexHints), hints)
  // A proven file of one episode has no `joined` and is passed on as before.
  assert.deepEqual(servedFileIndexHints([{ index: 3, path: 'Show - 04.mkv' }], 4), [{ index: 3, path: 'Show - 04.mkv', source: 'index' }])
  // Without the catalogue episode asked (a release played or queued by hand) no span is made.
  assert.deepEqual(servedFileIndexHints(saikiAnswer(7).selectedFiles), [{ index: 1, path: saikiFiles[1].path, source: 'index' }])
  // The server sends no field named `span`, and the app reads none from it: not on a proven file, not on a row's own hints.
  assert.deepEqual(servedFileIndexHints([{ index: 1, path: saikiFiles[1].path, span: { first: 6, last: 10 } }], 7), [{ index: 1, path: saikiFiles[1].path, source: 'index' }])
  assert.deepEqual(rowDeliveryStage({ fileIndexHints: [{ index: 1, path: saikiFiles[1].path, source: 'index', span: { first: 6, last: 10 } }] }).opts.fileIndexHints, [{ index: 1, path: saikiFiles[1].path, source: 'index' }])
  assert.deepEqual(rowDeliveryStage({ selectedFiles: saikiAnswer(7).selectedFiles, wantedEpisodes: [7] }).opts.fileIndexHints, [{ index: 1, path: saikiFiles[1].path, source: 'index' }])
  assert.deepEqual(stageMessage('x', PLAIN_PACK, undefined, [4], { fileIndexHints: [{ index: 3, path: 'Show - 04.mkv', source: 'index', span: 'junk' }] }).fileIndexHints, [{ index: 3, path: 'Show - 04.mkv', source: 'index' }])
})

const intentFor = (mediaId, answer) => ({ wantedEpisodes: answer.wantedEpisodes, targetMediaId: mediaId, targetEpisode: answer.asked, fileIndexHints: servedFileIndexHints(answer.selectedFiles, answer.asked) })

ok('Saiki K.: episode 7 downloads the file named 02, and that file is claimed for episode 7 with what it holds', () => {
  const seven = intentFor(SAIKI, saikiAnswer(7))
  assert.deepEqual(intentFileSelection(saikiFiles, seven).selectedFileIndexes, [1], 'the proven file, not the file whose name says 07')
  assert.deepEqual(servedTargetFileMappings(saikiFiles, [seven], [1]), [{ fileIndex: 1, targetMediaId: SAIKI, targetEpisode: 7, span: { first: 6, last: 10 } }])
  // Episode 8 asked next: the same file, proven again.
  const eight = intentFor(SAIKI, saikiAnswer(8))
  assert.deepEqual(servedTargetFileMappings(saikiFiles, [seven, eight], [1]), [
    { fileIndex: 1, targetMediaId: SAIKI, targetEpisode: 7, span: { first: 6, last: 10 } },
    { fileIndex: 1, targetMediaId: SAIKI, targetEpisode: 8, span: { first: 6, last: 10 } }
  ])
  // A hint whose span leaves the target's episode out (the app's own hint, made wrong on purpose) is not passed on; the claim
  // itself is the server's and stays.
  const odd = { ...seven, fileIndexHints: normalizeFileIndexHints([{ index: 1, path: saikiFiles[1].path, source: 'index', span: { first: 1, last: 5 } }]) }
  assert.deepEqual(servedTargetFileMappings(saikiFiles, [odd], [1]), [{ fileIndex: 1, targetMediaId: SAIKI, targetEpisode: 7 }])
})

// Onipan!: the same shape, here with files whose own numbering is not the catalogue's: the third file states 31-35 and holds
// catalogue episodes 11 to 15. The answer is for catalogue episode 13, its third.
const onipanFiles = Array.from({ length: 12 }, (_, i) => ({ path: `Onipan! [BD 1080p]/Onipan! - ${String(i + 1).padStart(2, '0')}.mkv`, name: `Onipan! - ${String(i + 1).padStart(2, '0')}.mkv`, length: 700_000_000 + i }))
const onipanAnswer = { asked: 13, wantedEpisodes: [33], selectedFiles: [{ index: 2, path: onipanFiles[2].path, joined: { lo: 31, hi: 35, episode: 33, place: 3, episodes: 5 } }] }

ok('Onipan!: a file whose own numbering differs is claimed for the catalogue episodes it holds', () => {
  const intent = intentFor(ONIPAN, onipanAnswer)
  assert.deepEqual(intent.fileIndexHints, [{ index: 2, path: onipanFiles[2].path, source: 'index', span: { first: 11, last: 15 } }])
  assert.deepEqual(intentFileSelection(onipanFiles, intent).selectedFileIndexes, [2], 'the proven file, not the file named 13 (there is none) or 33')
  assert.deepEqual(servedTargetFileMappings(onipanFiles, [intent], [2]), [{ fileIndex: 2, targetMediaId: ONIPAN, targetEpisode: 13, span: { first: 11, last: 15 } }])
  // Of two served files the one whose span holds the episode is the episode's, never the one whose name says the number
  // (hints as the app carries them).
  const hint = (index, span) => ({ index, path: onipanFiles[index].path, source: 'index', ...(span ? { span } : {}) })
  const two = { wantedEpisodes: [7], targetMediaId: ONIPAN, targetEpisode: 7, fileIndexHints: normalizeFileIndexHints([hint(1, { first: 6, last: 10 }), hint(6, { first: 31, last: 35 })]) }
  assert.deepEqual(servedTargetFileMappings(onipanFiles, [two], [1, 6]), [{ fileIndex: 1, targetMediaId: ONIPAN, targetEpisode: 7, span: { first: 6, last: 10 } }])
  // Without spans the name decides as before: file 07.
  const bare = { ...two, fileIndexHints: normalizeFileIndexHints([hint(1), hint(6)]) }
  assert.deepEqual(servedTargetFileMappings(onipanFiles, [bare], [1, 6]), [{ fileIndex: 6, targetMediaId: ONIPAN, targetEpisode: 7 }])
})

ok('two proofs of one file agree when they are the same episode, or two episodes inside the one span both state', () => {
  const span = { first: 6, last: 10 }
  assert.equal(proofsAgree({ mediaId: 1, episode: 7, span }, { mediaId: 1, episode: 8, span: { first: 6, last: 10 } }), true)
  assert.equal(proofsAgree({ mediaId: 1, episode: 7 }, { mediaId: 1, episode: 7 }), true)
  assert.equal(proofsAgree({ mediaId: 1, episode: 7 }, { mediaId: 1, episode: 8 }), false, 'no span: two claims')
  assert.equal(proofsAgree({ mediaId: 1, episode: 7, span }, { mediaId: 1, episode: 8 }), false, 'only one states the span')
  assert.equal(proofsAgree({ mediaId: 1, episode: 7, span }, { mediaId: 1, episode: 12, span: { first: 11, last: 15 } }), false, 'two spans')
  assert.equal(proofsAgree({ mediaId: 1, episode: 7, span }, { mediaId: 2, episode: 8, span }), false, 'two shows')
})

const strict = (mediaId, episode) => getHash(mediaId, { episode, client: true, fileOnly: true, seasonalRuntimeVerifiedOnly: true }, false, true, true) ?? []
const proofOf = (mapping, fileHash, files) => ({ ...mapping, fileHash, filePath: files[mapping.fileIndex].path })

ok('Saiki K. in the app\'s store: episodes 7 and 8 proved to file 02 are one record, and it answers for every episode the file holds', () => {
  const seven = intentFor(SAIKI, saikiAnswer(7))
  const eight = intentFor(SAIKI, saikiAnswer(8))
  // First episode 7 alone.
  replaceSeasonalFileMappings(SAIKI_PACK, servedTargetFileMappings(saikiFiles, [seven], [1]).map((m) => proofOf(m, 'saiki-02', saikiFiles)))
  assert.deepEqual(strict(SAIKI, 7), [SAIKI_PACK])
  // Then episode 8 is asked and the engine sends both proofs. Before: two claims on one file, both dropped, and neither episode was here.
  replaceSeasonalFileMappings(SAIKI_PACK, servedTargetFileMappings(saikiFiles, [seven, eight], [1]).map((m) => proofOf(m, 'saiki-02', saikiFiles)))
  assert.deepEqual(strict(SAIKI, 7), [SAIKI_PACK], 'episode 7 is still here')
  assert.deepEqual(strict(SAIKI, 8), [SAIKI_PACK], 'and so is episode 8')
  const record = globalThis.__kept.animeResolvedHash.find((item) => item.hash === SAIKI_PACK)
  assert.equal(record.files.length, 1, 'one record for the one file')
  assert.equal(record.files[0].episode, 6, 'filed under the first episode the file holds, whichever was asked')
  assert.deepEqual(record.files[0].episodeRange, { first: 6, last: 10 })
  assert.deepEqual(recordSpan(record.files[0]), { first: 6, last: 10 })
  // The file holds 6 to 10: all five are here, 5 and 11 are not.
  for (const episode of [6, 9, 10]) assert.deepEqual(strict(SAIKI, episode), [SAIKI_PACK], `episode ${episode} is in the same file`)
  for (const episode of [5, 11, 2]) assert.deepEqual(strict(SAIKI, episode), [], `episode ${episode} is not`)
  assert.equal(getId(SAIKI_PACK, { fileHash: 'saiki-02' }, true)?.episode, 6)
})

ok('Onipan! in the app\'s store: the same, and a file of another span stays its own record', () => {
  const a = { fileHash: 'onipan-02', filePath: onipanFiles[1].path, targetMediaId: ONIPAN, targetEpisode: 9, span: { first: 6, last: 10 } }
  const b = { fileHash: 'onipan-02', filePath: onipanFiles[1].path, targetMediaId: ONIPAN, targetEpisode: 6, span: { first: 6, last: 10 } }
  const c = { fileHash: 'onipan-07', filePath: onipanFiles[6].path, targetMediaId: ONIPAN, targetEpisode: 33, span: { first: 31, last: 35 } }
  replaceSeasonalFileMappings(ONIPAN_PACK, [a, b, c])
  const record = globalThis.__kept.animeResolvedHash.find((item) => item.hash === ONIPAN_PACK)
  assert.deepEqual(record.files.map((file) => [file.fileHash, file.episode, file.episodeRange]), [['onipan-02', 6, { first: 6, last: 10 }], ['onipan-07', 31, { first: 31, last: 35 }]])
  assert.deepEqual(strict(ONIPAN, 7), [ONIPAN_PACK])
  assert.deepEqual(strict(ONIPAN, 31), [ONIPAN_PACK])
  assert.deepEqual(strict(ONIPAN, 11), [])
})

ok('what is not a joined file is judged as before', () => {
  // Two episodes proved to one file with no span: two claims, neither stands.
  replaceSeasonalFileMappings(PLAIN_PACK, [
    { fileHash: 'p1', targetMediaId: 5, targetEpisode: 1 },
    { fileHash: 'p1', targetMediaId: 5, targetEpisode: 2 },
    { fileHash: 'p3', targetMediaId: 5, targetEpisode: 3 }
  ])
  assert.deepEqual(strict(5, 1), [])
  assert.deepEqual(strict(5, 2), [])
  assert.deepEqual(strict(5, 3), [PLAIN_PACK])
  // Spans that differ, or two shows: two claims as well.
  replaceSeasonalFileMappings(PLAIN_PACK, [
    { fileHash: 'p1', targetMediaId: 5, targetEpisode: 1, span: { first: 1, last: 5 } },
    { fileHash: 'p1', targetMediaId: 5, targetEpisode: 2, span: { first: 1, last: 4 } }
  ])
  assert.deepEqual(strict(5, 1), [])
  // A range read off a file's name is not a proof: it answers for no episode but its own.
  assert.equal(recordHoldsEpisode({ episode: 1, episodeRange: { first: 1, last: 12 } }, 5), false)
  assert.equal(recordHoldsEpisode({ episode: 1, episodeRange: { first: 1, last: 12 }, seasonalRuntimeVerified: true }, 5), true)
  assert.equal(recordHoldsEpisode({ episode: 1 }, 1), true)
  assert.equal(recordHoldsEpisode(null, 1), false)
})

ok('playing an episode: the download\'s one file known to be that episode is named, whatever the files are called', () => {
  // Saiki K. (stored above): any episode of 6 to 10 is the file 02; an episode of another file is not known here.
  for (const episode of [6, 7, 8, 10, '9']) assert.equal(provenFileHash(SAIKI_PACK, SAIKI, episode), 'saiki-02')
  for (const episode of [5, 11, 31, null, undefined, '', 'x']) assert.equal(provenFileHash(SAIKI_PACK, SAIKI, episode), null)
  assert.equal(provenFileHash(SAIKI_PACK.toUpperCase(), SAIKI, 7), 'saiki-02')
  assert.equal(provenFileHash(SAIKI_PACK, ONIPAN, 7), null, 'another show')
  assert.equal(provenFileHash('d'.repeat(40), SAIKI, 7), null, 'a download with no record')
  assert.equal(provenFileHash(ONIPAN_PACK, ONIPAN, 33), 'onipan-07')
  // The rule itself: proven or the viewer's own choice, exactly one file.
  const read = { fileHash: 'n7', mediaId: 9, episode: 7, parseObject: { file_name: 'Show - 07' } }
  const joined = { fileHash: 'n2', mediaId: 9, episode: 6, episodeRange: { first: 6, last: 10 }, seasonalRuntimeVerified: true }
  assert.equal(provenFileOf([read, joined], 9, 7), joined, 'the proven file, not the one whose name says 07')
  assert.equal(provenFileOf([read], 9, 7), null, 'a number read off a name is not asked here')
  assert.equal(provenFileOf([{ ...read, locked: true }], 9, 7)?.fileHash, 'n7', "the viewer's own choice counts")
  assert.equal(provenFileOf([{ ...read, locked: true }, joined], 9, 7), null, 'two files claim it: neither is named')
  assert.equal(provenFileOf([{ ...joined, failed: true }], 9, 7), null)
  assert.equal(provenFileOf(null, 9, 7), null)
})

ok('the player: the proven file is picked before any name, and "next" goes past the whole file', () => {
  // The player's view of the Saiki K. pack: file 02 carries its proven record, the others what their names read as.
  const show = { id: SAIKI }
  const proven = { name: 'Saiki - 02.mkv', fileHash: 'saiki-02', media: { ...getId(SAIKI_PACK, { fileHash: 'saiki-02' }, true), media: show } }
  const named = (n) => ({ name: `Saiki - ${String(n).padStart(2, '0')}.mkv`, fileHash: `saiki-${n}`, media: { media: show, episode: n, parseObject: { episode_number: n } } })
  const result = [named(1), proven, named(6), named(7), named(8)]
  // Episode 6 is asked (the proven record is filed under 6): the proven file, not the file named 06.
  assert.equal(pickPlaybackFile({ result, videoFiles: result, asked: { mediaId: SAIKI, episode: 6 } }).file, proven)
  // Episodes 7 and 8 as well: read off the names they are the files named 07 and 08, which hold 31 to 40.
  assert.equal(pickPlaybackFile({ result, videoFiles: result, asked: { mediaId: SAIKI, episode: 7 } }).file, proven)
  assert.equal(pickPlaybackFile({ result, videoFiles: result, asked: { mediaId: SAIKI, episode: 8 } }).file, proven)
  // An episode no file is proven for goes by the names, as before.
  assert.equal(pickPlaybackFile({ result, videoFiles: result, asked: { mediaId: SAIKI, episode: 1 } }).file, result[0])
  assert.deepEqual(pickPlaybackFile({ result, videoFiles: result, asked: { mediaId: SAIKI, episode: 40 } }), { file: null, missing: 40 })
  // What comes next: past the whole file for a proven joined file; the player's own counting for anything else.
  assert.equal(lastEpisodePlaying({ episode: 6, episodeRange: { first: 6, last: 10 }, joinedFile: true }), 10)
  assert.equal(lastEpisodePlaying({ episode: 2, episodeRange: { first: 6, last: 10 } }), 2, "a range guessed from the file's length is not a proven span")
  assert.equal(lastEpisodePlaying({ episode: 7 }), 7)
  assert.equal(lastEpisodePlaying({ episode: 7, joinedFile: true }), 7)
  assert.equal(lastEpisodePlaying(null), undefined)
})

ok('the Downloads row: a joined file is labelled by what it holds, not by the number in its name', () => {
  const record = globalThis.__kept.animeResolvedHash.find((item) => item.hash === SAIKI_PACK)
  // The engine's rows for the pack: file 02 wanted and done (its name reads as episode 2), file 07 not wanted.
  const liveRows = [
    { index: 1, name: 'Saiki - 02.mkv', episode: 2, size: 10, downloaded: 10, progress: 1, done: true, wanted: true, fileHash: 'saiki-02' },
    { index: 6, name: 'Saiki - 07.mkv', episode: 7, size: 10, downloaded: 0, progress: 0, done: false, wanted: false, fileHash: 'saiki-07' }
  ]
  const rows = rowsWithSpans(episodeRowsForCard({ liveRows, mappingFiles: record.files }), record.files)
  assert.equal(rows[0].episode, 6, 'the proven record\'s episode, not the name\'s 2')
  assert.deepEqual(rows[0].span, { first: 6, last: 10 })
  assert.equal(rowLabel(rows[0]), 'ep 06 ~ 10')
  assert.equal(rowSaid(rows[0]), 'episodes 6 to 10')
  assert.deepEqual(rowEpisodes(rows[0]), [6, 7, 8, 9, 10])
  assert.equal(rowEpisodeLabelFor(rows, SAIKI), '6 ~ 10', 'the card\'s badge')
  // A file nothing is proven for keeps the number its name reads as.
  assert.equal(rows[1].span, undefined)
  assert.equal(rowLabel(rows[1]), 'ep 07')
  assert.equal(rowSaid(rows[1]), 'episode 7')
  assert.deepEqual(rowEpisodes(rows[1]), [7])
  // Two joined files of one pack: the badge runs over both.
  const two = [{ wanted: true, episode: 6, span: { first: 6, last: 10 } }, { wanted: true, episode: 11, span: { first: 11, last: 15 } }]
  assert.equal(rowEpisodeLabelFor(two, SAIKI), '6 ~ 15')
  // No records, or none with a span: the rows are handed back as they are.
  assert.equal(rowsWithSpans(liveRows, null), liveRows)
  assert.equal(rowLabel({ episode: null, name: 'x'.repeat(50) }), 'x'.repeat(41) + '…')
  assert.deepEqual(rowEpisodes({ episode: null }), [])
})

ok('a proven joined file\'s record is kept past the week after which other records go stale', () => {
  const monthAgo = Date.now() - 30 * 24 * 60 * 60 * 1000
  const saiki = globalThis.__kept.animeResolvedHash.find((item) => item.hash === SAIKI_PACK)
  const plain = globalThis.__kept.animeResolvedHash.find((item) => item.hash === PLAIN_PACK)
  replaceSeasonalFileMappings(PLAIN_PACK, [{ fileHash: 'p3', targetMediaId: 5, targetEpisode: 3 }])
  for (const item of [saiki, plain]) { item.updatedAt = monthAgo; for (const file of item.files) file.updatedAt = monthAgo }
  // What the player asks for each file of a download (no "ignore the age"):
  assert.deepEqual(getId(SAIKI_PACK, { fileHash: 'saiki-02' })?.episodeRange, { first: 6, last: 10 }, 'the file named 02 is still episodes 6 to 10')
  assert.equal(getId(PLAIN_PACK, { fileHash: 'p3' }), null, 'an ordinary file\'s record goes stale as before (its name is read again)')
  // And what the Library asks about an episode of a download the app holds:
  const aged = (mediaId, episode) => getHash(mediaId, { episode, client: true, fileOnly: true }, false, false, true) ?? []
  assert.deepEqual(aged(SAIKI, 7), [SAIKI_PACK])
  assert.deepEqual(aged(5, 3), [])
  assert.equal(keptPastExpiry({ episode: 6, episodeRange: { first: 6, last: 10 }, seasonalRuntimeVerified: true }), true)
  assert.equal(keptPastExpiry({ episode: 6, episodeRange: { first: 6, last: 10 } }), false, 'a range read off a name is not a proof')
  assert.equal(keptPastExpiry({ episode: 6, seasonalRuntimeVerified: true }), false)
})

console.log(`joined-files-selftest: ok (${passed} passed)`)
process.exit(0)
