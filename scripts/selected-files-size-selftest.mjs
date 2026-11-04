// Size bands in binary units and packs judged by the bytes a streamed delivery downloads
// (verified-selection-v11 / benchmark profile all_content_verified_selection_v13).
//
// File sizes below are the live nyaa file lists of the packs the 360-show arm refused for size
// (.local/seeders-2026-10-18/machinery/filelists): Gantz Season 1 + 2 (nyaa 1937809), the
// Fullmetal Alchemist Brotherhood [Reaktor] pack with its OVAs (1028184) and True Tears S1+OVAs
// (1546756), as nyaa prints them (MiB / GiB, one decimal).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pickAcceptableRelease, selectedFilesPackCandidate, SELECTED_FILES_SIZE_VERSION } from '../common/modules/seasonal/grab/pick.js'
import { selectVerifiedRelease, selectedFilesSizeVerdict, applySelectedFilesSize, attemptHoldsSizeBand, bandSurvivesOutsideWalk,
  inspectionFileSelection, IN_BAND_UNUSABLE_REASONS, VERIFIED_SELECTION_VERSION } from '../common/modules/seasonal/grab/verifiedSelection.js'
import { manifestInspection } from '../common/modules/seasonal/grab/candidateInspection.js'
import { sizeBand, sizeBandCeilingBytes, DEFAULT_SIZE_BAND_UNITS, SIZE_BAND_UNITS } from '../common/modules/seasonal/grab/variety.js'
import { DEFAULT_SEASONAL } from '../common/modules/seasonal/defaults.js'
import { getSeasonalSettings, ensureSeasonalSettings } from '../common/modules/seasonal/settings.js'
import { settings as appSettings } from '@/modules/settings.js'

const MiB = 1024 ** 2
const GiB = 1024 ** 3
const MB = 1000 * 1000
const bytes = label => {
  const [n, unit] = label.split(' ')
  return Math.round(Number(n) * { MiB, GiB }[unit])
}
const settings = (patch = {}) => ({ ...DEFAULT_SEASONAL, enabled: true, autoGrab: true, allowUntrustedDownloads: true, autoGrabSize: 'standard',
  usenet: { ...DEFAULT_SEASONAL.usenet, enabled: false }, ...patch })

// --- Defaults: binary units, the same band names, and the settings screen saying so.
{
  assert.equal(DEFAULT_SIZE_BAND_UNITS, 'binary')
  assert.deepEqual([...SIZE_BAND_UNITS], ['binary', 'decimal', 'megabytes'])
  // AutoGrab bands in the owner's megabytes from 2026-10-31: standard 1500 MB or below (inclusive), mini and tiny strict.
  assert.equal(sizeBandCeilingBytes('standard', 24, 'megabytes'), 1500 * MB)
  assert.equal(sizeBand(1500 * MB, 24, 'megabytes'), 'standard')
  assert.equal(sizeBand(1500 * MB + 1, 24, 'megabytes'), 'huge')
  assert.equal(sizeBand(500 * MB, 24, 'megabytes'), 'standard')
  assert.equal(sizeBand(500 * MB - 1, 24, 'megabytes'), 'mini')
  assert.equal(sizeBand(300 * MB, 24, 'megabytes'), 'mini')
  assert.equal(DEFAULT_SEASONAL.autoGrabSize, 'standard', 'the default band is still Standard')
  assert.equal(sizeBandCeilingBytes('standard', 24), 1.5 * GiB)
  assert.equal(sizeBandCeilingBytes('mini', 24), 500 * MiB)
  assert.equal(sizeBandCeilingBytes('tiny', 24), 300 * MiB)
  // Every band moved from its decimal number to the same number in binary units.
  assert.equal(sizeBandCeilingBytes('mini', 24) / sizeBandCeilingBytes('mini', 24, 'decimal'), 1.024 ** 2)
  assert.equal(sizeBandCeilingBytes('tiny', 24) / sizeBandCeilingBytes('tiny', 24, 'decimal'), 1.024 ** 2)
  assert.equal(sizeBandCeilingBytes('standard', 24, 'decimal'), 1500 * MB)
  const ui = readFileSync(new URL('../common/routes/seasonal/settings/SeasonalTab.svelte', import.meta.url), 'utf8')
  for (const label of ['Standard — 1500 MB or below / 24-min episode', 'Mini encode — under 500 MB / 24-min episode',
    'Tiny encode — under 300 MB / 24-min episode', 'Highest quality — over 1500 MB / 24-min episode']) {
    assert.ok(ui.includes(label), `settings screen: ${label}`)
  }
  assert.ok(!/GiB|MiB/.test(ui.slice(ui.indexOf('Preferred Download Size'), ui.indexOf('AutoGrab Download Location'))), 'the size setting states megabytes only')
  assert.ok(ui.indexOf('AutoGrab Download Location') > ui.indexOf('Preferred Download Size'), 'the size card is followed by the download location')
  assert.ok(ui.includes('selected files'), 'the description says a pack is judged by its selected files')
}

// --- No migration is needed and none runs: the setting stores a band name, so whoever kept the
// default reads the new 1.5 GiB ceiling, and a custom choice is kept exactly as chosen.
{
  const previous = appSettings.value
  try {
    for (const [stored, expected] of [[undefined, 'standard'], ['standard', 'standard'], ['mini', 'mini'], ['tiny', 'tiny'], ['huge', 'huge'], ['', '']]) {
      const seasonal = stored === undefined ? { enabled: true } : { enabled: true, autoGrabSize: stored }
      appSettings.value = { ...previous, seasonal }
      assert.equal(getSeasonalSettings().autoGrabSize, expected, `stored ${JSON.stringify(stored)}`)
      assert.equal(ensureSeasonalSettings().autoGrabSize, expected, `ensured ${JSON.stringify(stored)}`)
      assert.equal(appSettings.value.seasonal.autoGrabSize, expected, 'the persisted value is the chosen one')
    }
    // A user on Mini keeps Mini, now measured in MiB: 510 MB (486 MiB) fits, 530 MB (505 MiB) does not.
    appSettings.value = { ...previous, seasonal: { enabled: true, autoGrabSize: 'mini' } }
    const mini = getSeasonalSettings().autoGrabSize
    assert.equal(sizeBand(510 * MB, 24), 'mini')
    assert.equal(sizeBand(530 * MB, 24), 'standard')
    assert.equal(mini, 'mini')
  } finally {
    appSettings.value = previous
  }
}

const gantz = { anilistId: 384, titles: ['Gantz'], rawSearchTitles: ['Gantz'], title: 'Gantz', nextEpisode: 1, episodes: 13,
  latestAired: 13, seasonHint: 1, format: 'TV', resolution: '1080', duration: 23 }
const gantzPack = { title: 'Gantz (2004) - Season 1 + 2 Complete [Blu-Ray (Spain) | 1080p x264 | Dual-Audio DTS-HD MA 2.0 / AC-3 2.0 | SRT]',
  infoHash: '19'.repeat(20), seeders: 34, size: '31.8 GiB', kind: 'torrent', host: 'nyaa', guid: 'https://nyaa.si/view/1937809' }
const gantzFiles = ['1.3 GiB', '1.2 GiB', '1.3 GiB', '1.2 GiB', '1.1 GiB', '1.0 GiB', '1.2 GiB', '1.2 GiB', '1.0 GiB', '1.0 GiB', '1.0 GiB',
  '1.1 GiB', '1.1 GiB', '1.1 GiB', '1.3 GiB', '1.4 GiB', '1.4 GiB', '1.3 GiB', '1.3 GiB', '1.5 GiB', '1.7 GiB', '1.2 GiB', '1.2 GiB',
  '1.1 GiB', '1.1 GiB', '1.2 GiB'].map((size, index) => ({
  path: `Gantz/Gantz.S0${index < 13 ? 1 : 2}E${String(index % 13 + 1).padStart(2, '0')}.1080p.BluRay.H264.DTS-HDMA-R9.mkv`, length: bytes(size) }))

// --- The picker: a 1503 MB 1080p episode is in the band now; a pack above it forms its own tier.
{
  const episode = { title: '[SubsPlease] Gantz - 01 (1080p) [ABCDEF01].mkv', infoHash: 'cd'.repeat(20), seeders: 50, size: 1503 * MB,
    kind: 'torrent', host: 'nyaa', trusted: true }
  const target = { ...gantz, duration: 24 }
  const taken = await pickAcceptableRelease([episode], target, settings(), {})
  assert.equal(taken.ok, true)
  assert.equal(taken.pick.sizeFallback, undefined, 'a 1.4 GiB SubsPlease episode is in band, not an oversized fallback')
  assert.equal(taken.pick.selectedFilesSize, undefined, 'a single episode carries no selected-files policy')
  const legacy = await pickAcceptableRelease([episode], target, settings(), { sizeBandUnits: 'decimal', oversizeFallback: false })
  assert.equal(legacy.reason, 'over_size_band', 'the decimal profile replays its recorded refusal')
  assert.equal(legacy.skips.find(skip => skip.reason === 'over_size_band').sizePolicy.band, 'huge')

  // Anitomy reads the Gantz season pack as "episode 2", so its listing measures one 34 GB episode.
  const strict = await pickAcceptableRelease([gantzPack], gantz, settings(), {})
  assert.equal(strict.reason, 'over_size_band', 'without streamed delivery the whole-torrent rule refuses the pack')
  const packed = await pickAcceptableRelease([gantzPack], gantz, settings(), { packSizeBySelectedFiles: true })
  assert.equal(packed.ok, true)
  assert.equal(packed.item.infoHash, gantzPack.infoHash)
  assert.equal(packed.pick.sizeFallback, undefined)
  assert.equal(packed.pick.selectedFilesSize.version, SELECTED_FILES_SIZE_VERSION)
  assert.equal(packed.pick.selectedFilesSize.pending, true, 'a pack-tier pick is measured by the walk before it can be delivered')
  assert.equal(packed.pick.selectedFilesSize.ceilingBytesPerEpisode, Math.round(1.5 * GiB * 23 / 24))
  assert.equal(packed.skips.find(skip => skip.reason === 'over_size_band').sizePolicy.selectedFilesPending, true)
  // The pack tier is not the band: a band-held re-pick and the Wave E preflight still refuse it.
  assert.equal((await pickAcceptableRelease([gantzPack], gantz, settings(), { packSizeBySelectedFiles: false })).reason, 'over_size_band')
  // A row the walk measured above the ceiling is oversized whatever the listing says.
  const measured = await pickAcceptableRelease([gantzPack], gantz, settings(),
    { packSizeBySelectedFiles: true, selectedFilesOverBand: [gantzPack.infoHash.toUpperCase()] })
  assert.equal(measured.reason, 'over_size_band')
  assert.equal(measured.skips.find(skip => skip.reason === 'over_size_band').sizePolicy.selectedFilesOverBand, true)
  // The band comes first: an in-band episode beats the pack tier.
  const both = await pickAcceptableRelease([gantzPack, { ...episode, title: '[SubsPlease] Gantz - 01 (1080p) [ABCDEF02].mkv' }], gantz, settings(),
    { packSizeBySelectedFiles: true })
  assert.equal(both.item.title.startsWith('[SubsPlease]'), true)
  assert.equal(both.pick.selectedFilesSize, undefined)
  // Which rows are packs.
  const rank = (title, extra = {}) => ({ kind: 'torrent', item: { title }, title, episodesCovered: 1, releaseEpisode: 1, releaseEpisodeLabel: '01', ...extra })
  assert.equal(selectedFilesPackCandidate(rank('[Grp] Show - 01 [1080p]'), gantz), false)
  assert.equal(selectedFilesPackCandidate(rank('[Grp] Show - 01v2 [1080p]'), gantz), false, 'a zero-padded number addresses an episode')
  assert.equal(selectedFilesPackCandidate(rank(gantzPack.title, { releaseEpisode: 2, releaseEpisodeLabel: '2' }), gantz), true)
  assert.equal(selectedFilesPackCandidate(rank('[Grp] Show 01-13 [BD]', { episodesCovered: 13, releaseEpisode: null }), gantz), true)
  assert.equal(selectedFilesPackCandidate(rank('[Grp] Show Complete + OVA', { releaseEpisode: null, releaseEpisodeLabel: '' }),
    { ...gantz, format: 'OVA', episodes: 1, latestAired: 1 }), true, 'an OVA inside a season pack')
  assert.equal(selectedFilesPackCandidate(rank('[Grp] Film [BD]', { releaseEpisode: null }), { format: 'MOVIE' }), false, 'one film is no pack')
  assert.equal(selectedFilesPackCandidate(rank('[Grp] Show 01-13', { episodesCovered: 13, kind: 'nzb' }), gantz), false, 'an NZB has no file selection')
  assert.equal(selectedFilesPackCandidate(rank('[Grp] Show 01-13', { episodesCovered: 13, sizeIsPerFile: true }), gantz), false)
}

// --- The verdict: real file lists, in and out of band.
const policy = (ceiling, minutes, pending = true, units = 'binary') => ({ version: SELECTED_FILES_SIZE_VERSION, ceiling, units,
  episodeMinutes: minutes, ceilingBytesPerEpisode: sizeBandCeilingBytes(ceiling, minutes, units), pending })
{
  // Gantz S1+S2: the walk downloads S01E01 (1.3 GiB) of a 31.8 GiB pack.
  const gantzSelection = { files: gantzFiles, selectedFileIndexes: [0], wholePackFallback: false, wantedEpisodes: [1] }
  const inBand = selectedFilesSizeVerdict(policy('standard', 23), gantzSelection)
  assert.equal(inBand.status, 'in_band')
  assert.equal(inBand.bytes, bytes('1.3 GiB'))
  assert.equal(inBand.episodesDelivered, 1)
  assert.equal(selectedFilesSizeVerdict(policy('standard', 23, true, 'decimal'), gantzSelection).status, 'in_band')
  assert.equal(selectedFilesSizeVerdict(policy('mini', 23), gantzSelection).status, 'over_band')
  // Season 2 episode 8 is 1.7 GiB: above Standard at 23 minutes (1.44 GiB).
  assert.equal(selectedFilesSizeVerdict(policy('standard', 23), { ...gantzSelection, selectedFileIndexes: [20] }).status, 'over_band')

  // Fullmetal Alchemist Brotherhood OVAs inside the [Reaktor] series pack (22.4 GiB, 267 seeders): the
  // 4-minute OVA's Standard ceiling is 256 MiB; the OVA files are 140-206 MiB, the series episodes 300-490 MiB.
  const fma = ['187.1 MiB', '140.0 MiB', '206.1 MiB', '195.6 MiB', '363.4 MiB', '359.2 MiB'].map((size, index) => ({
    path: index < 4 ? `[Reaktor] Fullmetal Alchemist Brotherhood OVA - E${index + 1} v2 [1080p].mkv`
      : `[Reaktor] Fullmetal Alchemist Brotherhood - E0${index - 3} v2 [1080p].mkv`, length: bytes(size) }))
  for (const index of [0, 1, 2, 3]) {
    assert.equal(selectedFilesSizeVerdict(policy('standard', 4), { files: fma, selectedFileIndexes: [index], wantedEpisodes: [index + 1] }).status, 'in_band')
  }
  assert.equal(selectedFilesSizeVerdict(policy('standard', 4), { files: fma, selectedFileIndexes: [4], wantedEpisodes: [1] }).status, 'over_band',
    'a series episode picked for the OVA would be over the OVA ceiling')
  assert.equal(selectedFilesSizeVerdict(policy('mini', 4), { files: fma, selectedFileIndexes: [0], wantedEpisodes: [1] }).status, 'over_band')
  // `wantedEpisodes` are alternative numbers of the target's one episode (seasonal 1, mapped 13), never several
  // episodes: two selected files are one episode's download (393 MiB against 256 MiB), not two halves of it.
  const two = selectedFilesSizeVerdict(policy('standard', 4), { files: fma, selectedFileIndexes: [0, 2], wantedEpisodes: [1, 3] })
  assert.equal(two.episodesDelivered, 1)
  assert.equal(two.bytes, bytes('187.1 MiB') + bytes('206.1 MiB'))
  assert.equal(two.status, 'over_band')
  // A two-part episode (two files, one wanted episode) is never divided in two.
  assert.equal(selectedFilesSizeVerdict(policy('standard', 4), { files: fma, selectedFileIndexes: [0, 2], wantedEpisodes: [1] }).status, 'over_band')

  // An OVA inside a season pack: True Tears S1+OVAs (5.1 GiB) for the 8-minute special.
  const trueTears = [['True Tears - S01E01 - But I Gave My Tears Away.mkv', '368.4 MiB'], ['True Tears - S00E01 - Special 1.mkv', '5.4 MiB'],
    ['True Tears - S00E09 - The Story Of Raigomaru And Jibeta.mkv', '161.6 MiB']].map(([path, size]) => ({ path, length: bytes(size) }))
  assert.equal(selectedFilesSizeVerdict(policy('standard', 8), { files: trueTears, selectedFileIndexes: [2], wantedEpisodes: [1] }).status, 'in_band')
  assert.equal(selectedFilesSizeVerdict(policy('tiny', 8), { files: trueTears, selectedFileIndexes: [2], wantedEpisodes: [1] }).status, 'over_band',
    'Tiny at 8 minutes is 100 MiB')
  assert.equal(selectedFilesSizeVerdict(policy('tiny', 8), { files: trueTears, selectedFileIndexes: [1], wantedEpisodes: [1] }).status, 'in_band')

  // The torrent client deselects only video files: fonts, subtitles, external audio, music and scans always
  // download with the episode, so they count. A BD box whose 1.3 GiB episode fits but whose commentary tracks
  // and OST make the episode's download 16.7 GiB is not in band.
  const box = [...gantzFiles.slice(0, 13),
    ...gantzFiles.slice(0, 13).map((_, index) => ({ path: `Gantz/Audio/Gantz.S01E${String(index + 1).padStart(2, '0')}.Commentary.mka`, length: 900 * MiB })),
    { path: 'Gantz/OST/disc1.flac', length: 4 * GiB }, { path: 'Gantz/Fonts/font.ttf', length: 200 * 1024 }]
  const boxed = selectedFilesSizeVerdict(policy('standard', 23), { files: box, selectedFileIndexes: [0], wantedEpisodes: [1] })
  assert.equal(boxed.status, 'over_band', 'non-video payload always downloads')
  assert.equal(boxed.alwaysDownloadedBytes, 13 * 900 * MiB + 4 * GiB + 200 * 1024)
  assert.equal(boxed.bytes, bytes('1.3 GiB') + boxed.alwaysDownloadedBytes)
  // Fonts alone stay in band, and a selected subtitle is not counted twice.
  const fonts = [gantzFiles[0], { path: 'Gantz/Gantz.S01E01.ass', length: 80 * 1024 }, { path: 'Gantz/Fonts/font.ttf', length: 200 * 1024 }]
  const fonted = selectedFilesSizeVerdict(policy('standard', 23), { files: fonts, selectedFileIndexes: [0, 1], wantedEpisodes: [1] })
  assert.equal(fonted.status, 'in_band')
  assert.equal(fonted.bytes, bytes('1.3 GiB') + 280 * 1024)
  // A selection with no video makes the client fall back to every video in the pack: unmeasurable.
  assert.equal(selectedFilesSizeVerdict(policy('standard', 23), { files: fonts, selectedFileIndexes: [1], wantedEpisodes: [1] }).status, 'unmeasured')
  // A non-video file without a length leaves the download unknown.
  assert.equal(selectedFilesSizeVerdict(policy('standard', 23), { files: [gantzFiles[0], { path: 'Gantz/OST.flac' }], selectedFileIndexes: [0] }).status, 'unmeasured')

  // Nothing measurable: no policy, no list, an invalid or whole-pack selection, a file without a length.
  assert.equal(selectedFilesSizeVerdict(null, gantzSelection), null)
  for (const selection of [{}, { files: gantzFiles, selectedFileIndexes: [] }, { files: gantzFiles, selectedFileIndexes: [99] },
    { files: gantzFiles, selectedFileIndexes: [0, 0] }, { ...gantzSelection, wholePackFallback: true },
    { files: [{ path: 'a.mkv' }], selectedFileIndexes: [0] }]) {
    assert.equal(selectedFilesSizeVerdict(policy('standard', 23), selection).status, 'unmeasured', JSON.stringify(selection).slice(0, 80))
  }
  // The real inspection's own selection over the real Gantz list: it picks S01E01.
  const manifest = { infoHash: gantzPack.infoHash, files: gantzFiles }
  const inspected = manifestInspection({ ...gantzPack }, gantz, manifest)
  assert.equal(inspected.verification.verdict, 'verified')
  assert.deepEqual(inspected.delivery.selectedFileIndexes, [0])
  assert.equal(selectedFilesSizeVerdict(policy('standard', 23), { files: manifest.files, selectedFileIndexes: inspected.delivery.selectedFileIndexes,
    wholePackFallback: inspected.delivery.wholePackFallback, wantedEpisodes: inspected.delivery.deliveryPlan.wantedEpisodes }).status, 'in_band')

  // The refusal and its precedence.
  const over = { status: 'over_band', pending: false }
  assert.deepEqual(applySelectedFilesSize('accepted', 'verified_delivery', over), { decision: 'rejected', reason: 'over_size_band', sizeRefused: true })
  assert.deepEqual(applySelectedFilesSize('unproven', 'delivery_unproven', over), { decision: 'rejected', reason: 'over_size_band', sizeRefused: true })
  for (const reason of ['dead_swarm', 'private_tracker_only', 'unsafe_torrent', 'contradicted_delivery']) {
    assert.equal(applySelectedFilesSize('rejected', reason, over).reason, reason, `${reason} outranks the size refusal`)
  }
  assert.equal(applySelectedFilesSize('accepted', 'verified_delivery', { status: 'in_band', pending: true }).reason, 'verified_delivery')
  // Unknown file list: a pack-tier pick falls back to the whole-torrent rule (refused); a band pick keeps its outcome.
  assert.equal(applySelectedFilesSize('unproven', 'delivery_unavailable', { status: 'unmeasured', pending: true }).reason, 'over_size_band')
  assert.equal(applySelectedFilesSize('unproven', 'delivery_unavailable', { status: 'unmeasured', pending: false }).reason, 'delivery_unavailable')
  assert.equal(applySelectedFilesSize('accepted', 'verified_delivery', null).reason, 'verified_delivery')
  assert.ok(IN_BAND_UNUSABLE_REASONS.includes('over_size_band'), 'a measured size refusal leaves the band with no survivor')
  assert.equal(attemptHoldsSizeBand(false, 'delivery_unproven', true), false, 'a pack-tier attempt never holds the band')
  // v13: the hold expires after one failed attempt of any kind, a metadata timeout included.
  for (const reason of ['delivery_unproven', 'delivery_unavailable', 'availability_invalid', 'not_trusted', 'over_size_band']) {
    assert.equal(attemptHoldsSizeBand(false, reason, false), false, `${reason}: the hold expires after one failed attempt`)
  }
  // Files verified with the swarm unmeasured is no failure: that release is the walk's delivery if nothing better turns up in band.
  assert.equal(attemptHoldsSizeBand(false, 'availability_unproven', false), true, 'a verified release with an unmeasured swarm still holds')
  assert.equal(attemptHoldsSizeBand(false, 'availability_unproven', true), false, 'a pack-tier attempt never holds the band')
  assert.equal(attemptHoldsSizeBand({ ceiling: 'standard' }, 'availability_unproven', false), false, 'an oversized pick never holds the band')
  // Older profiles replay the hold they were recorded under (holdExpiresAfterOne false).
  // v12: files read ambiguous leave the band with no deliverable survivor; v11 and older (unprovenUnusable false) still held it.
  assert.equal(attemptHoldsSizeBand(false, 'delivery_unproven', false, true, false), false)
  assert.equal(attemptHoldsSizeBand(false, 'delivery_unproven', false, false, false), true)
  assert.equal(attemptHoldsSizeBand(false, 'delivery_unavailable', false, true, false), true, 'v12: a metadata timeout still held')
  assert.equal(attemptHoldsSizeBand(false, 'availability_unproven', false, true, false), true, 'v12: an unmeasured swarm still held')
  assert.equal(attemptHoldsSizeBand(false, 'over_size_band', false, true, false), false)
  assert.equal(attemptHoldsSizeBand(false, 'delivery_unproven', true, true, false), false, 'v12: a pack-tier attempt never held the band')
  assert.deepEqual(inspectionFileSelection({ manifest: { files: gantzFiles }, deliverySelectedFileIndexes: [0], deliveryWholePackFallback: false,
    deliveryPlan: { wantedEpisodes: [1] } }), gantzSelection)
}

// --- The walk, with the real picker and an inspector over the real Gantz file list.
const inspectionFor = (item, target, files, verdict = null) => {
  const manifest = { infoHash: item.infoHash, files }
  const inspected = manifestInspection(item, target, manifest)
  return { manifest, deliveryPlan: inspected.delivery.deliveryPlan, deliverySelectedFileIndexes: inspected.delivery.selectedFileIndexes,
    deliveryWholePackFallback: inspected.delivery.wholePackFallback, verification: verdict ? { ...inspected.verification, verdict } : inspected.verification }
}
assert.equal(VERIFIED_SELECTION_VERSION, 'verified-selection-v19')
{
  const ledger = { packSizeBySelectedFiles: true }
  let calls = 0
  const walk = await selectVerifiedRelease({ items: [gantzPack], target: gantz, settings: settings(), ledger,
    inspectCandidate: async item => { calls++; return inspectionFor(item, gantz, gantzFiles) } })
  assert.equal(walk.ok, true, walk.reason)
  assert.equal(walk.reason, 'verified_delivery')
  assert.equal(walk.attempts[0].selectedFilesSize.status, 'in_band')
  assert.equal(walk.attempts[0].selectedFilesSize.bytes, bytes('1.3 GiB'))
  assert.equal(walk.result.pick.selectedFilesSize.pending, true)
  assert.equal(calls, 1)

  // A 12-minute target puts the same 1.3 GiB file above Standard (0.75 GiB): refused, and with neither a listing
  // nor a manifest proof of identity for the oversized fallback the walk ends at the picker's own over_size_band.
  const short = { ...gantz, duration: 12, rawSearchTitles: [] }
  const refused = await selectVerifiedRelease({ items: [gantzPack], target: short, settings: settings(), ledger,
    inspectCandidate: async item => inspectionFor(item, short, gantzFiles, 'ambiguous') })
  assert.equal(refused.ok, false)
  assert.deepEqual(refused.attempts.map(attempt => attempt.reason), ['over_size_band'])
  assert.equal(refused.attempts[0].selectedFilesSize.status, 'over_band')
  assert.equal(refused.reason, 'over_size_band')
  assert.equal(refused.sizeBandHold, null, 'a pack-tier attempt never holds the band')

  // The listing verifier calls an unspanned pack `ambiguous`, so the oversized fallback never takes it. A pack
  // whose title states its span (`01-13`) and that it can prove: refused for its selected files, it stays in the
  // pool, and the fallback takes it on the inspection already made (no second one), as the whole-torrent rule would.
  const proven = { ...gantz, duration: 12 }
  const rangePack = { title: '[Grp] Gantz 01-13 [BD 1080p]', infoHash: '1b'.repeat(20), seeders: 30, size: '15.6 GiB', kind: 'torrent',
    host: 'nyaa', guid: 'https://nyaa.si/view/2' }
  calls = 0
  const fallback = await selectVerifiedRelease({ items: [rangePack], target: proven, settings: settings(), ledger,
    inspectCandidate: async item => { calls++; return inspectionFor(item, proven, gantzFiles.slice(0, 13), 'verified') } })
  assert.equal(calls, 1, 'the oversized re-pick re-uses the size-refused inspection')
  assert.deepEqual(fallback.attempts.map(attempt => attempt.reason), ['over_size_band', 'verified_delivery'])
  assert.ok(fallback.attempts[1].result.pick.sizeFallback, 'the second attempt is the oversized fallback')
  assert.equal(fallback.attempts[1].result.pick.selectedFilesSize, undefined)
  assert.equal(fallback.ok, true)

  // Streamed download off: no flag, so no pack tier and no selected-files policy: the whole torrent decides.
  const whole = await selectVerifiedRelease({ items: [gantzPack], target: gantz, settings: settings(), ledger: {},
    inspectCandidate: async () => { throw new Error('a pack above the ceiling is never inspected without streamed delivery') } })
  assert.equal(whole.ok, false)
  assert.equal(whole.reason, 'over_size_band')

  // File list unknown (metadata unavailable): the whole-torrent rule stands for the pack-tier pick.
  const unknown = await selectVerifiedRelease({ items: [gantzPack], target: { ...gantz, rawSearchTitles: [] }, settings: settings(), ledger,
    inspectCandidate: async () => ({ verification: { verdict: 'unavailable' }, fetchReason: 'metadata_timeout' }) })
  assert.deepEqual(unknown.attempts.map(attempt => attempt.reason), ['over_size_band'])
  assert.equal(unknown.attempts[0].selectedFilesSize.status, 'unmeasured')
  assert.equal(unknown.ok, false)

  // An in-band pack whose selection is above the ceiling is refused too, and does not hold the band; its verified
  // manifest then lets the oversized fallback take it (below), on the same inspection.
  const inBandPack = { title: '[Grp] Gantz 01-13 [BD 1080p]', infoHash: '1a'.repeat(20), seeders: 30, size: 13 * 1.2 * GiB, kind: 'torrent',
    host: 'nyaa', guid: 'https://nyaa.si/view/1' }
  const fat = gantzFiles.slice(0, 13).map((file, index) => ({ ...file, length: index === 0 ? 3 * GiB : file.length }))
  const fatWalk = await selectVerifiedRelease({ items: [inBandPack], target: { ...gantz, rawSearchTitles: [] }, settings: settings(), ledger,
    inspectCandidate: async item => inspectionFor(item, gantz, fat, 'verified') })
  assert.equal(fatWalk.attempts[0].result.pick.selectedFilesSize.pending, false, 'a band pick carries the policy, not pending')
  assert.deepEqual(fatWalk.attempts.map(attempt => attempt.reason), ['over_size_band', 'verified_delivery'])
  assert.equal(fatWalk.attempts[0].selectedFilesSize.status, 'over_band')
  assert.equal(fatWalk.sizeBandHold, null)
  assert.ok(fatWalk.result.pick.sizeFallback)

  // A verified manifest is the oversized fallback's identity proof for a release refused for its selected files:
  // an unspanned season pack the listing verifier calls ambiguous, delivered in band before (MTBB Bakemonogatari,
  // episode 1 at 1823 MiB), stays deliverable as the fallback. An unproven manifest is no such proof.
  const unspanned = { title: '[Grp] Gantz [BD 1080p]', infoHash: '1c'.repeat(20), seeders: 30, size: 13 * 1.2 * GiB, kind: 'torrent',
    host: 'nyaa', guid: 'https://nyaa.si/view/3' }
  for (const [verdict, expected] of [['verified', ['over_size_band', 'verified_delivery']], ['ambiguous', ['over_size_band']]]) {
    let inspections = 0
    const rescued = await selectVerifiedRelease({ items: [unspanned], target: gantz, settings: settings(), ledger,
      inspectCandidate: async item => { inspections++; return inspectionFor(item, gantz, fat, verdict) } })
    assert.deepEqual(rescued.attempts.map(attempt => attempt.reason), expected, verdict)
    assert.equal(inspections, 1, `${verdict}: one inspection`)
    assert.equal(rescued.ok, verdict === 'verified')
    if (verdict === 'verified') assert.ok(rescued.result.pick.sizeFallback, 'delivered as the oversized fallback, with its evidence')
  }

  // The pack tier through the walk: a pack over the ceiling by its listing whose episode file fits, but whose
  // always-downloaded non-video payload does not, is refused, never delivered.
  const boxPack = { title: '[Grp] Gantz 01-13 [BD 1080p FLAC]', infoHash: '1d'.repeat(20), seeders: 30, size: 13 * bytes('1.3 GiB') + 13 * 900 * MiB + 4 * GiB,
    kind: 'torrent', host: 'nyaa', guid: 'https://nyaa.si/view/4' }
  const boxFiles = [...gantzFiles.slice(0, 13),
    ...gantzFiles.slice(0, 13).map((_, index) => ({ path: `Gantz/Audio/Gantz.S01E${String(index + 1).padStart(2, '0')}.Commentary.mka`, length: 900 * MiB })),
    { path: 'Gantz/OST/disc1.flac', length: 4 * GiB }]
  const boxWalk = await selectVerifiedRelease({ items: [boxPack], target: { ...gantz, rawSearchTitles: [] }, settings: settings(), ledger,
    inspectCandidate: async item => inspectionFor(item, gantz, boxFiles, 'ambiguous') })
  assert.equal(boxWalk.ok, false)
  assert.equal(boxWalk.attempts[0].reason, 'over_size_band')
  assert.equal(boxWalk.attempts[0].selectedFilesSize.status, 'over_band')

  // The oversized fallback sizes a measured row by its measured download, not by the listing average that read it
  // in band: the pack averaging 1.2 GiB whose episode download is 3 GiB loses to a verified 1.6 GiB single.
  const single = { title: '[Other] Gantz - 01 [1080p]', infoHash: '1e'.repeat(20), seeders: 40, size: bytes('1.6 GiB'), kind: 'torrent',
    host: 'nyaa', guid: 'https://nyaa.si/view/5' }
  const ordered = await selectVerifiedRelease({ items: [{ ...inBandPack, seeders: 300 }, single], target: gantz, settings: settings(), ledger,
    inspectCandidate: async item => item.infoHash === inBandPack.infoHash ? inspectionFor(item, gantz, fat, 'verified')
      : inspectionFor(item, gantz, [{ path: 'Gantz - 01 [1080p].mkv', length: single.size }], 'verified') })
  assert.deepEqual(ordered.attempts.map(attempt => [attempt.result.item.infoHash, attempt.reason]),
    [[inBandPack.infoHash, 'over_size_band'], [single.infoHash, 'verified_delivery']])
  assert.equal(ordered.result.pick.sizeFallback.smallest.hash, single.infoHash)
  // Alone in the fallback it is still taken, and reported at its measured 3 GiB.
  const alone = await selectVerifiedRelease({ items: [inBandPack], target: { ...gantz, rawSearchTitles: [] }, settings: settings(), ledger,
    inspectCandidate: async item => inspectionFor(item, gantz, fat, 'verified') })
  assert.equal(alone.ok, true)
  assert.equal(alone.result.pick.sizeFallback.bytesPerEpisode, 3 * GiB)
  assert.equal(alone.result.pick.sizeFallback.band, 'huge')

  // The band probe never counts the pack tier as a survivor.
  let probeLedger = null
  await bandSurvivesOutsideWalk([gantzPack], gantz, settings(), ledger, async (pool, t, s, received) => { probeLedger = received; return { ok: false } })
  assert.equal(probeLedger.packSizeBySelectedFiles, false)
  assert.equal(probeLedger.oversizeFallback, false)
}

// --- Production passes the flag only with streamed download on (the Wave E preflight that opted out went with the extended sources).
{
  // The app walks nothing (port audit G1): the setting reaches the server's walk as the `torrentStreamedDownload` preference.
  const client = readFileSync(new URL('../common/modules/seasonal/grab/client.js', import.meta.url), 'utf8')
  assert.equal(client.match(/packSizeBySelectedFiles/g)?.length ?? 0, 0, 'no ledger of the app\'s own')
  const prefs = readFileSync(new URL('../common/modules/seasonal/grab/rankPrefs.js', import.meta.url), 'utf8')
  assert.match(prefs, /set\('torrentStreamedDownload', bool\(g\.torrentStreamedDownload\)\)/)
}

// --- v15, the real case (Issho ni H Shiyo, full-9a17c728): the walk measured `[Abysswalker] ... [1080p][WEB-DL]` above the
// ceiling by its selected file (`- 01-03`, 2.18 GB for a 19-minute OVA) and verified its manifest, but it is a RAW-pass row and
// every English row had failed, so the narrowed re-pick's fallback-language opt-out shut the oversized tier and the walk never
// returned to it. Under walk proof it is de-prioritised, not excluded: the re-pick takes it as the oversized fallback.
{
  const issho = { anilistId: 7730, idMal: 7730, aliasOwners: [], displayTitle: 'Issho ni H Shiyo', title: 'Issho ni H Shiyo', english: "Let's Have Sex",
    enabled: true, behind: 0, rawSearchTitles: ['Issho ni H Shiyo', "Let's Have Sex"], titles: ['Issho ni H Shiyo', 'issho ni h shiyo', "Let's Have Sex", 'let s have sex'],
    searchQueries: ['issho ni h shiyo', 'let s have sex'], format: 'OVA', episodes: 6, nextEpisode: 1, latestAired: 6, progress: 0, allowedEpisodes: [1],
    year: 2009, duration: 19, startAirDate: '2009-12-19T15:00:00.000Z' }
  const hash = '4df025692252b6fee1e9972463f64ef7942969c2'
  const row = { title: '[Abysswalker] Issho ni H Shiyo! (一緒にHしよっ) [1080p][WEB-DL]', infoHash: hash, seeders: 18, size: 5153960755, kind: 'torrent',
    host: 'sukebei', guid: 'https://sukebei.nyaa.si/view/4448034', link: 'https://sukebei.nyaa.si/download/4448034.torrent', fallbackLanguage: true, languageLabel: 'Japanese' }
  const measured = { packSizeBySelectedFiles: true, selectedFilesOverBand: [hash], selectedFilesVerified: [hash], selectedFilesBytesPerEpisode: { [hash]: 2184821999 },
    fallbackLanguageOversize: false }
  const strict = await pickAcceptableRelease([{ ...row }], issho, settings(), measured)
  assert.equal(strict.ok, false, 'v14: the RAW pass of a narrowed re-pick never returns to it')
  assert.equal(strict.reason, 'over_size_band')
  const walked = await pickAcceptableRelease([{ ...row }], issho, settings(), { ...measured, oversizeWalkProof: true })
  assert.equal(walked.ok, true, walked.reason)
  assert.equal(walked.item.infoHash, hash)
  assert.equal(walked.pick.sizeFallback.bytesPerEpisode, 2184821999, 'sized by its measured episode download')
}

console.log('PASS selected-files size: binary bands, settings kept, packs judged by their selected files')
