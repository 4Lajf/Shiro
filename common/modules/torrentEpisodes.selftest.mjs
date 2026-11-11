// The downloads page's per-episode logic (`torrentEpisodes.js`): owner rules D1-D3.
//
// D1  every download keeps its per-episode list, completed and single-file ones too, and episode 0 is an episode
//     all along the stage/play path.
// D2  the episode picker opens by itself when the downloads side cannot tell which file is which: once per
//     torrent/episode, never in the player, never over another modal, never chained.
// D3  the picker offers episode 0 and the entry's OVA / Special / ONA entries, and a locked correction wins over
//     the filename parse on the row.
import assert from 'node:assert/strict'
import { rowEpisodeLabelFor } from './torrentEpisodeLabel.js'
import {
  isEpisodeNumber, playbackEpisode, stagedEpisodeList, rowsFromMappings, mergeEpisodeRows, episodeRowsForCard,
  episodePickerCandidate, pickerAutoOpenKey, shouldAutoOpenPicker, PICKER_AUTO_OPEN_COOLDOWN_MS,
  createEpisodeRowMemory, createOnceGate, createStagedTargetMemory, episodePickerChoices
} from './torrentEpisodes.js'

const HASH = 'a'.repeat(40)
const row = (index, episode, extra = {}) => ({
  index, name: `[Grp] Show - ${String(episode ?? 'xx').padStart(2, '0')}.mkv`, episode, size: 100, downloaded: 50,
  progress: 0.5, done: false, wanted: true, fileHash: `f${index}`, ...extra
})

// --- D1: episode 0 survives; a missing episode never becomes 0 ---------------------------------------------------
assert.equal(isEpisodeNumber(0), true)
assert.equal(isEpisodeNumber('0'), true)
assert.equal(isEpisodeNumber(12), true)
for (const value of [null, undefined, '', ' ', false, true, -1, 1.5, NaN, 'ep1']) assert.equal(isEpisodeNumber(value), false, String(value))
assert.equal(playbackEpisode(0, 7), 0, 'episode 0 is played, not the previous episode')
assert.equal(playbackEpisode(undefined, 7), 7)
assert.equal(playbackEpisode(null, 7), 7)
assert.equal(playbackEpisode(3, 7), 3)
assert.deepEqual(stagedEpisodeList(undefined, 0), [0], 'a stage for episode 0 asks the worker for episode 0')
assert.deepEqual(stagedEpisodeList([], 0), [0])
assert.deepEqual(stagedEpisodeList(undefined, null), [], 'Number(null) === 0 must not become a request for episode 0')
assert.deepEqual(stagedEpisodeList(undefined, undefined), [])
assert.deepEqual(stagedEpisodeList([0, 1, '2', 2, null, ''], 9), [0, 1, 2])

// --- D1: the list stays after completion and for single-file torrents ----------------------------------------------
const live = [row(0, 1), row(1, 2, { wanted: false })]
assert.equal(episodeRowsForCard({ liveRows: live }).length, 2, 'live rows while staged')
assert.equal(episodeRowsForCard({ liveRows: [row(0, 5)] }).length, 1, 'a single-file torrent lists its one row')

const memoryWrites = []
let persisted = null
const memory = createEpisodeRowMemory({ load: () => persisted, save: (value) => { persisted = value; memoryWrites.push(value) } })
memory.remember(HASH.toUpperCase(), live, true)
memory.remember(HASH, live.map((r) => ({ ...r, downloaded: 60, progress: 0.6 })), true)
assert.equal(memoryWrites.length, 1, 'progress ticks alone do not rewrite storage')
memory.remember(HASH, live.map((r) => r.index === 0 ? { ...r, done: true } : r), true)
assert.equal(memoryWrites.length, 2, 'a file finishing is a real change')
const recalled = memory.recall(HASH)
assert.equal(recalled.rows.length, 2)
assert.equal(recalled.wholePackFallback, true, 'the whole-pack fallback is remembered so the list can still say so')

// A restart: only the persisted copy is left, without byte progress.
const restored = createEpisodeRowMemory({ load: () => persisted })
const afterRestart = restored.recall(HASH)
assert.equal(afterRestart.rows.length, 2)
assert.equal(afterRestart.rows[0].done, true)
assert.equal(afterRestart.rows[0].progress, 1)
assert.equal(afterRestart.rows[1].wanted, false)

const completedRows = episodeRowsForCard({ liveRows: [], remembered: afterRestart, finished: true })
assert.equal(completedRows.length, 2, 'a completed card lists the remembered rows')
assert.ok(completedRows.filter((r) => r.wanted).every((r) => r.done && r.progress === 1), 'a finished torrent\'s wanted rows are done')
assert.equal(completedRows.find((r) => !r.wanted).done, false, 'a skipped file is not claimed as downloaded')
const pausedRows = episodeRowsForCard({ liveRows: [], remembered: memory.recall(HASH), finished: false })
assert.equal(pausedRows[1].done, false)

// No remembered rows (a torrent completed before this build): the stored file mappings stand in.
const mappings = [
  { fileHash: 'm1', episode: 1, mediaId: 10, parseObject: { file_name: '[Grp] Show - 01 [1080p].mkv' } },
  { fileHash: 'm2', episode: 0, mediaId: 10, seasonalRuntimeVerified: true, seasonalFilePath: 'Show/Show - 00.mkv' },
  { fileHash: 'm1', episode: 1, mediaId: 10 }
]
const fromMappings = episodeRowsForCard({ liveRows: [], remembered: null, mappingFiles: mappings, finished: true })
assert.deepEqual(fromMappings.map((r) => [r.fileHash, r.episode, r.name, r.done]), [
  ['m1', 1, '[Grp] Show - 01 [1080p].mkv', true],
  ['m2', 0, 'Show - 00.mkv', true]
], 'mapping rows keep episode 0, dedupe by file, and name the file')
assert.equal(fromMappings[0].index, null, 'a mapping row has no torrent index, so it can never be dropped by index')
assert.deepEqual(rowsFromMappings(null), [])

memory.forget(HASH)
assert.equal(memory.recall(HASH), null, 'an untracked torrent forgets its rows')
assert.equal(persisted[HASH], undefined)

// Bounded: the oldest torrents fall out of storage.
let bounded = null
const small = createEpisodeRowMemory({ load: () => bounded, save: (value) => { bounded = value }, limit: 2 })
for (const hash of ['b', 'c', 'd']) small.remember(hash.repeat(40), [row(0, 1)])
assert.deepEqual(Object.keys(bounded).sort(), ['c'.repeat(40), 'd'.repeat(40)])

// --- D3: a correction wins over the parse; the picker offers 0 and the specials ------------------------------------
const merged = mergeEpisodeRows([row(0, 3), row(1, null), row(2, 4), row(3, 5)], [
  { fileHash: 'f0', episode: 0, locked: true, mediaId: 10 },
  { fileHash: 'f1', episode: 7, mediaId: 10 },
  { fileHash: 'f2', episode: 9, mediaId: 10 },
  { fileHash: 'f3', episode: 6, mediaId: 10, failed: true }
])
assert.deepEqual(merged.map((r) => [r.episode, r.parsedEpisode, r.locked, r.failed]), [
  [0, 3, true, false], // the user's locked correction (episode 0) beats the parse
  [7, null, false, false], // the resolver numbers what the parse could not
  [4, 4, false, false], // an unlocked resolver guess does not override a parsed number
  [5, 5, false, true] // a failed resolve is carried for the picker
])

const series = {
  id: 10,
  episodes: 12,
  title: { userPreferred: 'Show' },
  relations: {
    edges: [
      { relationType: 'SIDE_STORY', node: { id: 11, type: 'ANIME', format: 'OVA', episodes: 2, title: { userPreferred: 'Show OVA' } } },
      { relationType: 'OTHER', node: { id: 12, type: 'ANIME', format: 'SPECIAL', episodes: null, title: { romaji: 'Show Specials' } } },
      { relationType: 'SEQUEL', node: { id: 13, type: 'ANIME', format: 'TV', episodes: 12, title: { userPreferred: 'Show 2' } } },
      { relationType: 'SOURCE', node: { id: 14, type: 'MANGA', format: 'MANGA', title: { userPreferred: 'Show (manga)' } } },
      { relationType: 'ADAPTATION', node: { id: 15, type: 'ANIME', format: 'OVA', episodes: 1, title: { userPreferred: 'Other OVA' } } },
      { relationType: 'SIDE_STORY', node: { id: 11, type: 'ANIME', format: 'OVA', episodes: 2, title: { userPreferred: 'Show OVA' } } }
    ]
  }
}
const choices = episodePickerChoices(series, { maxEpisode: 12, currentEpisode: 0, currentMediaId: 10 })
assert.deepEqual(choices.episodes.map((c) => c.episode), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 'episode 0 is offered first')
assert.equal(choices.episodes[0].current, true)
assert.deepEqual(choices.extras.map((e) => [e.mediaId, e.format, e.title, e.choices.map((c) => c.episode)]), [
  [11, 'OVA', 'Show OVA', [1, 2]],
  [12, 'SPECIAL', 'Show Specials', [1]]
], 'OVA and Special entries are offered; a TV sequel, a manga and an adaptation are not; repeats once')
const repointed = episodePickerChoices(series, { maxEpisode: 12, currentEpisode: 2, currentMediaId: 11 })
assert.equal(repointed.episodes.some((c) => c.current), false)
assert.equal(repointed.extras[0].choices[1].current, true, 'a file already re-pointed at the OVA shows as that OVA episode')
const unknownCount = episodePickerChoices({ id: 20 }, { maxEpisode: 0, currentEpisode: null })
assert.deepEqual(unknownCount.episodes.map((c) => c.episode), [0], 'an entry with no count still offers episode 0')

// --- D2: when the picker opens by itself ---------------------------------------------------------------------------
assert.equal(episodePickerCandidate([row(0, 1), row(1, 2)]), null, 'a cleanly numbered pack needs no question')
assert.equal(episodePickerCandidate([row(0, null)], { episodeCount: 1 }), null, 'a film\'s one file needs no number')
assert.equal(episodePickerCandidate([row(0, null)], { episodeCount: 12 })?.reason, 'unresolved', 'a single unnumbered file of a series')
assert.equal(episodePickerCandidate([row(0, 1), row(1, null)])?.row.fileHash, 'f1')
assert.equal(episodePickerCandidate([row(0, 1), row(1, null, { wanted: false })]), null, 'a skipped file is not asked about')
assert.equal(episodePickerCandidate([row(0, 1), row(1, null, { fileHash: '' })]), null, 'a row without a file identity cannot be re-pointed')
assert.equal(episodePickerCandidate([row(0, 1), row(1, null, { locked: true })]), null, 'a locked row is never asked about again')
assert.equal(episodePickerCandidate([row(0, 3, { failed: true })])?.reason, 'resolve_failed')
const dup = episodePickerCandidate([row(0, 1), row(1, 1)])
assert.equal(dup?.reason, 'ambiguous')
assert.equal(dup.row.fileHash, 'f0')
assert.equal(episodePickerCandidate([row(0, 1, { locked: true }), row(1, 1)])?.row.fileHash, 'f1', 'the unlocked twin of a locked number is the doubt')
assert.equal(episodePickerCandidate([row(0, 1), row(1, 2)], { wholePackFallback: true, stagedEpisode: 5 })?.reason, 'whole_pack')
assert.equal(episodePickerCandidate([row(0, 1), row(1, 2)], { wholePackFallback: true }).reason, 'whole_pack')
assert.equal(episodePickerCandidate([row(0, 0), row(1, 2)], { wholePackFallback: true, stagedEpisode: 0 }), null, 'a pack that names the staged episode 0 is not a doubt')
assert.equal(episodePickerCandidate([]), null)

assert.equal(pickerAutoOpenKey(HASH.toUpperCase(), 0), `${HASH}:0`)
assert.equal(pickerAutoOpenKey(HASH, null), `${HASH}:pack`)
assert.equal(pickerAutoOpenKey('', 1), '')

const candidate = episodePickerCandidate([row(0, null)], { episodeCount: 12 })
const base = { candidate, key: pickerAutoOpenKey(HASH, 3), alreadyShown: false, completed: false, page: 'torrent_manager', modalCount: 0, mediaId: 10, now: 1_000_000, lastAutoOpenAt: 0 }
assert.equal(shouldAutoOpenPicker(base), true)
assert.equal(shouldAutoOpenPicker({ ...base, page: 'player' }), false, 'never while the user is in the player')
assert.equal(shouldAutoOpenPicker({ ...base, modalCount: 1 }), false, 'never over another modal (opening the picker would close it)')
assert.equal(shouldAutoOpenPicker({ ...base, alreadyShown: true }), false, 'once per torrent/episode')
assert.equal(shouldAutoOpenPicker({ ...base, completed: true }), false, 'a finished download keeps its button instead')
assert.equal(shouldAutoOpenPicker({ ...base, mediaId: null }), false, 'no entry, nothing to list')
assert.equal(shouldAutoOpenPicker({ ...base, candidate: null }), false)
assert.equal(shouldAutoOpenPicker({ ...base, key: '' }), false)
assert.equal(shouldAutoOpenPicker({ ...base, lastAutoOpenAt: base.now - 1000 }), false, 'closing one picker never opens the next at once')
assert.equal(shouldAutoOpenPicker({ ...base, lastAutoOpenAt: base.now - PICKER_AUTO_OPEN_COOLDOWN_MS }), true)

// The gate, as the card drives it: reactive re-runs after the first open change nothing.
let gateStore = null
const gate = createOnceGate({ load: () => gateStore, save: (value) => { gateStore = value } })
let opened = 0
const drive = (now, page = 'torrent_manager', modalCount = 0) => {
  const key = pickerAutoOpenKey(HASH, 3)
  if (!shouldAutoOpenPicker({ ...base, key, page, modalCount, now, alreadyShown: gate.has(key), lastAutoOpenAt: gate.lastAt })) return
  gate.mark(key, now)
  opened++
}
drive(1_000, 'player') // in the player: wait, and do not spend the one open
drive(2_000, 'torrent_manager', 1) // another modal open: wait
assert.equal(opened, 0)
for (let t = 3_000; t < 3_000 + 10 * PICKER_AUTO_OPEN_COOLDOWN_MS; t += 5_000) drive(t) // every stats tick and modal close
assert.equal(opened, 1, 'the picker opens exactly once for a torrent/episode, however often the card re-evaluates')
const gateAfterRestart = createOnceGate({ load: () => gateStore })
assert.equal(gateAfterRestart.has(pickerAutoOpenKey(HASH, 3)), true, 'and not again after a restart')
assert.equal(gateAfterRestart.has(pickerAutoOpenKey(HASH, 4)), false)

// The staged entry stands in for the missing animehash mapping on the card (D2/D3 need an entry to list).
let stagedStore = null
const staged = createStagedTargetMemory({ load: () => stagedStore, save: (value) => { stagedStore = value } })
staged.remember(HASH.toUpperCase(), { mediaId: 10, episode: 0 })
assert.deepEqual(staged.recall(HASH), { mediaId: 10, episode: 0 }, 'episode 0 is kept')
staged.remember(HASH, { mediaId: 10, episode: null })
assert.deepEqual(staged.recall(HASH), { mediaId: 10, episode: null }, 'a batch stage with no episode is not episode 0')
staged.remember('not-a-hash', { mediaId: 10, episode: 1 })
staged.remember('b'.repeat(40), { mediaId: 0, episode: 1 })
assert.equal(staged.recall('not-a-hash'), null)
assert.equal(staged.recall('b'.repeat(40)), null, 'no entry, nothing remembered')
assert.deepEqual(createStagedTargetMemory({ load: () => stagedStore }).recall(HASH), { mediaId: 10, episode: null }, 'survives a restart')
staged.forget(HASH)
assert.equal(staged.recall(HASH), null)
assert.equal(createStagedTargetMemory({ load: () => { throw new Error('storage down') } }).recall(HASH), null, 'broken storage reads as empty')

// Storage not loaded yet: nothing is written over it, and what happened meanwhile is kept once it loads.
let ready = false
const held = { [HASH]: { at: 1 } }
const saves = []
const lateGate = createOnceGate({ load: () => { if (!ready) throw new Error('not loaded'); return held }, save: (value) => saves.push(value) })
lateGate.mark(pickerAutoOpenKey('c'.repeat(40), 1), 5)
assert.equal(saves.length, 0, 'no write over storage that has not loaded')
assert.equal(lateGate.has(pickerAutoOpenKey('c'.repeat(40), 1)), true, 'the gate still holds in memory')
ready = true
assert.equal(lateGate.has(HASH), true, 'the stored keys are read once storage is up')
assert.equal(lateGate.has(pickerAutoOpenKey('c'.repeat(40), 1)), true, 'and the key marked meanwhile survives the merge')
lateGate.mark(pickerAutoOpenKey('d'.repeat(40), 1), 6)
assert.deepEqual(Object.keys(saves.at(-1)).sort(), [HASH, pickerAutoOpenKey('c'.repeat(40), 1), pickerAutoOpenKey('d'.repeat(40), 1)].sort())

// D1: episode 0 is picked out of a pack like any other episode; a missing episode is not 0.
{
  const { wantedEpisodeFileIndexes } = await import('./anime/episodeFromName.js')
  const names = ['[Grp] Show - 00 [1080p].mkv', '[Grp] Show - 01 [1080p].mkv', '[Grp] Show - 02 [1080p].mkv']
  assert.deepEqual(wantedEpisodeFileIndexes(names, [0]), [0])
  assert.deepEqual(wantedEpisodeFileIndexes(names, [2]), [2])
  assert.deepEqual(wantedEpisodeFileIndexes(names, [null]), [], 'null never becomes episode 0')
  assert.deepEqual(wantedEpisodeFileIndexes(names, ['']), [])
}

// A season hint that matches no file never leaves a silent nothing.
{
  const { episodePickerCandidate: candidate, restageAfterChoice } = await import('./torrentEpisodes.js')
  const vetoed = [
    { index: 0, fileHash: 'v0', name: '[G] Show S2 - 01.mkv', episode: 1, wanted: false },
    { index: 1, fileHash: 'v1', name: '[G] Show S2 - 02.mkv', episode: 2, wanted: false }
  ]
  // Every file vetoed, nothing wanted: the picker opens on the first file.
  assert.deepEqual(candidate(vetoed, { selectionVetoed: true }), { row: vetoed[0], reason: 'vetoed' })
  // Not vetoed and nothing wanted (e.g. every episode dropped by the user): no picker.
  assert.equal(candidate(vetoed, {}), null)
  // Vetoed but a sibling intent still selects a file: that is downloading, no picker for the veto.
  assert.equal(candidate([{ ...vetoed[0], wanted: true }, vetoed[1]], { selectionVetoed: true }), null)
  // Every file already locked by the user: nothing left to ask.
  assert.equal(candidate(vetoed.map((r) => ({ ...r, locked: true })), { selectionVetoed: true }), null)
  // The answer re-stages the chosen episode without the derived hint that vetoed it.
  assert.deepEqual(restageAfterChoice({ restageOnChoice: true }, { episode: 2 }), { episodes: [2], opts: { skipDeliveryHints: true } })
  assert.deepEqual(restageAfterChoice({ restageOnChoice: true }, { episode: 0 }), { episodes: [0], opts: { skipDeliveryHints: true } })
  // A picker answer on a torrent that is downloading only relabels the file.
  assert.equal(restageAfterChoice({ restageOnChoice: false }, { episode: 2 }), null)
  assert.equal(restageAfterChoice({ restageOnChoice: true }, { episode: null }), null)
}

// Re-pointing one file to an OVA changes that file only.
{
  const { torrentMediaIdForFiles } = await import('./torrentEpisodes.js')
  const TV = 154587
  const OVA = 170068
  const pack = Array.from({ length: 12 }, (_, i) => ({ fileHash: `f${i}`, mediaId: TV, episode: i + 1 }))
  // The user re-points file 11 to the OVA: 11 files still say TV, so the card stays on TV.
  const repointed = pack.map((f, i) => i === 11 ? { ...f, mediaId: OVA, episode: 1, locked: true } : f)
  assert.equal(torrentMediaIdForFiles(repointed, TV, OVA), TV)
  // A single-file torrent is its file: re-pointing it moves the torrent.
  assert.equal(torrentMediaIdForFiles([{ fileHash: 'x', mediaId: OVA, locked: true }], TV, OVA), OVA)
  // The first mapping of a fresh pack sets it; a tie keeps the current entry; failed files do not vote.
  assert.equal(torrentMediaIdForFiles([{ fileHash: 'a', mediaId: TV }], undefined, TV), TV)
  assert.equal(torrentMediaIdForFiles([{ fileHash: 'a', mediaId: TV }, { fileHash: 'b', mediaId: OVA }], TV, OVA), TV)
  assert.equal(torrentMediaIdForFiles([{ fileHash: 'a', mediaId: OVA }, { fileHash: 'b', mediaId: TV, failed: true }], TV, OVA), OVA)
  // A pack that really is mostly the OVA collection follows its files.
  assert.equal(torrentMediaIdForFiles([{ mediaId: OVA }, { mediaId: OVA }, { mediaId: TV }], TV, OVA), OVA)
  assert.equal(torrentMediaIdForFiles([], TV, OVA), OVA)
  // A staged 3-file pack has no mappings yet, so the one
  // re-pointed file is the only one. Its 2 unmapped siblings vote for the staged entry.
  const onlyRepointed = [{ fileHash: 'f1', mediaId: OVA, episode: 1, locked: true }]
  assert.equal(torrentMediaIdForFiles(onlyRepointed, TV, OVA), OVA, 'without the file count the lone mapping wins (the bug)')
  assert.equal(torrentMediaIdForFiles(onlyRepointed, TV, OVA, 3), TV)
  // A one-file torrent still follows its file, file count or not.
  assert.equal(torrentMediaIdForFiles(onlyRepointed, TV, OVA, 1), OVA)
  // No known entry to keep: the written one stands.
  assert.equal(torrentMediaIdForFiles(onlyRepointed, undefined, OVA, 3), OVA)
}

// The card's episode badge: only the card's own show counts.
{
  const ELFEN = 226
  const KATANA = 6594
  const w = (episode, mediaId) => ({ wanted: true, episode, ...(mediaId != null ? { mediaId } : {}) })
  // A pack holding Elfen Lied 03 and Katanagatari 02 read "2 ~ 3" on the Elfen Lied card.
  assert.equal(rowEpisodeLabelFor([w(3, ELFEN), w(2, KATANA)], ELFEN), '3')
  assert.equal(rowEpisodeLabelFor([w(3, ELFEN), w(2, KATANA)], KATANA), '2')
  // One show: a run is a range, a single episode its number, gaps are listed.
  assert.equal(rowEpisodeLabelFor([w(1, ELFEN), w(2, ELFEN), w(3, ELFEN)], ELFEN), '1 ~ 3')
  assert.equal(rowEpisodeLabelFor([w(5, ELFEN)], ELFEN), '5')
  assert.equal(rowEpisodeLabelFor([w(1, ELFEN), w(5, ELFEN)], ELFEN), '1, 5')
  assert.equal(rowEpisodeLabelFor([1, 3, 5, 7, 9].map((n) => w(n, ELFEN)), ELFEN), '1 ~ 9')
  // Rows not identified yet (no show on them) count as the card's; rows not wanted or without a number do not count.
  assert.equal(rowEpisodeLabelFor([w(1), w(2), { wanted: false, episode: 9 }, { wanted: true, episode: null }], ELFEN), '1 ~ 2')
  assert.equal(rowEpisodeLabelFor([], ELFEN), '')
  // The card's show unknown: every wanted row counts (as before).
  assert.equal(rowEpisodeLabelFor([w(3, ELFEN), w(4, ELFEN)], undefined), '3 ~ 4')
}

console.log('torrentEpisodes selftest: ok')
