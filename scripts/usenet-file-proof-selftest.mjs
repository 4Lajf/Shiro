/**
 * Self-test for Usenet proven, selected and sized by its files (`usenetFileProof`, nzb-fallback-files-v1, profile v36).
 *
 * Real case: Anime Tosho's NZB of `[YakuboEncodes] Cowboy Bebop - 01 ~ 26 + Movie` (scripts/usenet-file-proof.fixture.nzb: its head and
 * the files of episodes 01-03 as posted, two segments kept per file). The NZB is the manifest: each file's name from its subject, its
 * decoded size from the byte count the subject ends with, PAR2 sets apart. The walk's own inspection selects episode 01's file, the
 * download client gets an NZB of that file and its PAR2 set only, and the selection is what the size preference measures.
 *
 * Size: an oversized post is ranked after every post that fits, never excluded; a pack is sized by its selected files (in band by its
 * listing average but above it by its episode's file: refused once, then offered by the oversized tier). Archive-only posts are
 * proven by the set's own name alone. Guards: no flag replays v1 (oversized NZBs excluded, whole post), a dangerous file refuses the
 * post, a post naming another episode is refused, a selection the NZB does not hold trims nothing, and the strict benchmark's v36
 * record replays from its receipts while v28's stays v1.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const { parseNzb, nzbManifest, nzbManifestFromXml, nzbSelectedFiles, nzbSelectionByNames, trimNzb, nzbFileBytes, fileNameFromSubject } =
  await import('../common/modules/seasonal/grab/nzbManifest.js')
const { pickAcceptableRelease } = await import('../common/modules/seasonal/grab/pick.js')
const { screenNzbDelivery, screenNzbFallback, nzbDeliveryInspection, NZB_FALLBACK_VERSION, NZB_FALLBACK_FILES_VERSION, NZB_FALLBACK_DEAD_HASH_FILES_VERSION } =
  await import('../common/modules/seasonal/grab/verifiedSelection.js')
const { createNyaaExistenceChecker } = await import('../common/modules/seasonal/grab/nyaaExistence.js')
const { DEFAULT_SEASONAL } = await import('../common/modules/seasonal/defaults.js')
const { runUsenetFallback, replayUsenetFallback, usenetFallbackWalk, usenetFallbackDeadHashLookups, strictUsenetFallbackLedger, USENET_FALLBACK_PROFILES } =
  await import('./strict-usenet-fallback.mjs')
/** The merged profile: v44 with the files screen. */
const MERGED_PROFILE = 'all_content_verified_selection_v50'

let checks = 0
async function ok (name, fn) {
  await fn()
  checks++
  console.log(`  ok ${name}`)
}

const GiB = 1024 ** 3
const MiB = 1024 ** 2
const xml = readFileSync(new URL('./usenet-file-proof.fixture.nzb', import.meta.url), 'utf8')
const settings = { ...DEFAULT_SEASONAL, enabled: true, autoGrab: true, allowUntrustedDownloads: true, allowRemake: true, autoGrabSize: 'standard',
  groupPriority: 'equivalent', usenet: { ...DEFAULT_SEASONAL.usenet, enabled: true, preferDelivery: 'auto', clientUrl: 'http://sab.invalid', clientApiKey: 'k' } }
const v1 = { isSeenHash: () => false, isClaimed: () => false, packSizeBySelectedFiles: true, nzbFilesPending: true }
const v2 = { ...v1, usenetFileProof: true, nzbManifestPending: true }
// An Anime Tosho post naming no listing is deletion-checked through its torrent's hash (G1): the record names a live nyaa listing.
const liveListing = async () => ({ status: 200, json: JSON.stringify({ id: 1, source: 'nyaa', nyaa_id: 1 }) })
const exists = createNyaaExistenceChecker({ request: async () => ({ status: 200 }), lookupByHash: liveListing })

const bebop = { anilistId: 1, displayTitle: 'Cowboy Bebop', title: 'Cowboy Bebop', titles: ['Cowboy Bebop'], rawSearchTitles: ['Cowboy Bebop'],
  nextEpisode: 1, episodes: 26, latestAired: 26, format: 'TV', seasonHint: 1, resolution: '1080', duration: 24 }
const bebopNzb = { title: '[YakuboEncodes] Cowboy Bebop - 01 ~ 26 + Movie [BD 1080p 10bit][x265 HEVC][Dual Audio 5.1]', kind: 'nzb', host: 'animetosho',
  link: 'https://feed.animetosho.net/nzb/269775', nzbUrl: 'https://feed.animetosho.net/nzb/269775', guid: 'nzb:269775',
  infoHash: '9fb439a81e07747607a8266376afae6dbe0b78ee', size: '10614521872', isBatch: true, seeders: null, trusted: false, pubDate: '2020-05-28T16:22:01Z' }
const ep01 = '[YakuboEncodes] Cowboy Bebop - 01 [BD 1080p 10bit][x265 HEVC][Dual Audio 5.1].mkv'

/** One screen run as AutoGrab runs it: the picker's pick, then the screen with the NZB read through `manifests`. */
async function screen (items, target, ledger, manifests = {}) {
  const initialResult = await pickAcceptableRelease(items, target, settings, ledger)
  const asked = []
  const screened = await screenNzbDelivery({ items, target, settings, initialResult, ledger, confirmExists: exists,
    fetchNzbManifest: async (item) => { asked.push(item.guid); return manifests[item.guid] ?? null } })
  return { initialResult, screened, asked }
}

/** A one-post NZB: one `<file>` per name, its decoded size stated as Nyuu writes it. */
const postXml = (title, files) => `<?xml version="1.0" encoding="utf-8"?><nzb xmlns="http://www.newzbin.com/DTD/2003/nzb"><head><meta type="title">${title}</meta></head>` +
  files.map(([name, bytes], i) => `<file poster="p" date="1" subject="${title} [${i + 1}/${files.length}] - &quot;${name}&quot; yEnc (1/1) ${bytes}"><groups><group>a.b.test</group></groups>` +
    `<segments><segment bytes="${Math.ceil(bytes * 1.02)}" number="1">m${i}@x</segment></segments></file>`).join('') + '</nzb>'
const post = (title, files) => nzbManifestFromXml(postXml(title, files))
const nzbRow = (n, title, size, extra = {}) => ({ title, kind: 'nzb', host: 'animetosho', link: `https://feed.animetosho.net/nzb/${n}`,
  nzbUrl: `https://feed.animetosho.net/nzb/${n}`, guid: `nzb:${n}`, infoHash: String(n % 10).repeat(40), size: String(size), seeders: null, trusted: false, ...extra })
const pipeline = { anilistId: 2, displayTitle: 'Pipeline Show', title: 'Pipeline Show', titles: ['Pipeline Show'], rawSearchTitles: ['Pipeline Show'],
  nextEpisode: 1, episodes: 12, latestAired: 12, format: 'TV', seasonHint: 1, resolution: '1080', duration: 24 }

await ok('the real NZB is a manifest: names from subjects, decoded sizes stated by Nyuu, PAR2 apart, paths under the post title', async () => {
  const files = parseNzb(xml)
  assert.equal(files.length, 18)
  assert.equal(fileNameFromSubject(files[1].subject), ep01)
  assert.equal(nzbFileBytes(files[1]), 369428089, 'the decoded count, not the articles\' yEnc bytes')
  const manifest = nzbManifestFromXml(xml)
  assert.equal(manifest.name, bebopNzb.title)
  assert.deepEqual(manifest.files.map((file) => [file.path.split('/').at(-1), file.length]),
    [[ep01, 369428089], [ep01.replace('- 01', '- 02'), 323177479], [ep01.replace('- 01', '- 03'), 259562313]])
  assert.ok(manifest.files.every((file) => file.path.startsWith(`${bebopNzb.title}/`)))
  assert.equal(manifest.par2.length, 15)
  assert.equal(manifest.archive, null)
})

await ok('real case: the walk\'s inspection selects episode 01 from the post, and the client gets that file and its PAR2 set only', async () => {
  const manifest = nzbManifestFromXml(xml)
  const { screened, asked } = await screen([bebopNzb], bebop, v2, { [bebopNzb.guid]: manifest })
  assert.deepEqual(asked, [bebopNzb.guid])
  assert.equal(screened.ok, true)
  assert.deepEqual(screened.result.item.nzbSelection, { source: 'nzb', archive: false, files: [ep01] })
  assert.deepEqual(screened.attempts.map((a) => [a.reason, a.files?.source, a.files?.verdict]), [['nzb_delivery', 'nzb', 'accepted']])
  const keep = nzbSelectionByNames(manifest, screened.result.item.nzbSelection)
  const trimmed = parseNzb(trimNzb(xml, keep)).map((file) => fileNameFromSubject(file.subject))
  assert.deepEqual(trimmed.sort(), [ep01, ...['', '.vol00+01', '.vol01+02', '.vol03+04', '.vol07+06'].map((vol) => ep01.replace(/\.mkv$/, `${vol}.par2`))].sort())
  // Episode 2 of the same post selects its own file.
  const second = await screen([bebopNzb], { ...bebop, nextEpisode: 2 }, v2, { [bebopNzb.guid]: manifest })
  assert.deepEqual(second.screened.result.item.nzbSelection.files, [ep01.replace('- 01', '- 02')])
})

await ok('without the flag the screen is v1: no manifest read, no selection, the post downloads whole', async () => {
  const { screened, asked } = await screen([bebopNzb], bebop, v1, { [bebopNzb.guid]: nzbManifestFromXml(xml) })
  assert.deepEqual(asked, [])
  assert.equal(screened.ok, false, 'a batch listing alone never proves the episode')
  assert.equal(screened.reason, 'unread_delivery_unverified')
})

await ok('a big post is ranked after every post that fits, never excluded; without the flag it stays excluded', async () => {
  const remux = nzbRow(11, '[Remux] Pipeline Show - 01 [BD 1080p Remux]', 6 * GiB)
  const fits = nzbRow(12, '[Group] Pipeline Show - 01 [1080p]', 500 * MiB)
  const manifests = { [remux.guid]: post(remux.title, [['[Remux] Pipeline Show - 01 [BD 1080p Remux].mkv', 6 * GiB]]),
    [fits.guid]: post(fits.title, [['[Group] Pipeline Show - 01 [1080p].mkv', 500 * MiB]]) }
  const legacy = await pickAcceptableRelease([remux], pipeline, settings, v1)
  assert.equal(legacy.reason, 'over_size_band')
  const alone = await screen([remux], pipeline, v2, manifests)
  assert.equal(alone.initialResult.pick.sizeFallback.chosen.title, remux.title)
  assert.equal(alone.screened.ok, true)
  assert.deepEqual(alone.screened.result.item.nzbSelection.files, ['[Remux] Pipeline Show - 01 [BD 1080p Remux].mkv'])
  const both = await screen([remux, fits], pipeline, v2, manifests)
  assert.equal(both.screened.result.item.guid, fits.guid, 'the post that fits first')
  // The fitting post is another episode's: refused by its files, and the big one is taken after it.
  const wrong = { ...manifests, [fits.guid]: post(fits.title, [['[Group] Pipeline Show - 02 [1080p].mkv', 500 * MiB]]) }
  const after = await screen([remux, fits], pipeline, v2, wrong)
  assert.deepEqual(after.screened.attempts.map((a) => [a.result.item.guid, a.reason]), [[fits.guid, 'unread_delivery_unverified'], [remux.guid, 'nzb_delivery']])
})

await ok('a pack is sized by its selected files: refused once in band, then offered by the oversized tier; a pack tier pick fits', async () => {
  const names = Array.from({ length: 12 }, (_, i) => `[Group] Pipeline Show - ${String(i + 1).padStart(2, '0')} [1080p].mkv`)
  // 4.8 GiB for 12 episodes reads 400 MiB each, but episode 01 is a 3 GiB file.
  const heavy = nzbRow(21, '[Group] Pipeline Show (01-12) [1080p] [Batch]', 4.8 * GiB, { isBatch: true })
  const heavyFiles = names.map((name, i) => [name, i === 0 ? 3 * GiB : Math.round(1.8 * GiB / 11)])
  const run = await screen([heavy], pipeline, v2, { [heavy.guid]: post(heavy.title, heavyFiles) })
  assert.equal(run.initialResult.pick.selectedFilesSize.pending, false)
  assert.deepEqual(run.screened.attempts.map((a) => [a.reason, a.selectedFilesSize?.status ?? null]), [['over_size_band', 'over_band'], ['nzb_delivery', null]])
  assert.equal(run.screened.ok, true)
  assert.equal(run.screened.result.pick.sizeFallback.chosen.title, heavy.title, 're-picked by the oversized tier, sized by its measured episode')
  assert.deepEqual(run.screened.result.item.nzbSelection.files, [names[0]])
  // 30 GiB for 12 episodes is above the band by its listing, but episode 01's file is 1 GiB: the pack tier takes it.
  const big = nzbRow(22, '[Group] Pipeline Show (01-12) [BD 1080p] [Batch]', 30 * GiB, { isBatch: true })
  const bigRun = await screen([big], pipeline, v2, { [big.guid]: post(big.title, names.map((name, i) => [name, i === 0 ? GiB : 29 * GiB / 11])) })
  assert.equal(bigRun.initialResult.pick.selectedFilesSize.pending, true)
  assert.deepEqual(bigRun.screened.attempts.map((a) => [a.reason, a.selectedFilesSize?.status]), [['nzb_delivery', 'in_band']])
  // With the oversized tiers shut (a held band), the measured post is not taken: the screen ends on the size.
  const held = await screen([heavy], pipeline, { ...v2, oversizeFallback: false }, { [heavy.guid]: post(heavy.title, heavyFiles) })
  assert.equal(held.screened.ok, false)
  assert.equal(held.screened.reason, 'over_size_band')
})

await ok('rar-packed posts: only the set\'s own name proves them, as a single episode\'s file name would', async () => {
  const parts = (stem) => [[`${stem}.part1.rar`, 400 * MiB], [`${stem}.part2.rar`, 100 * MiB], [`${stem}.par2`, 40000]]
  const named = post('[Group] Pipeline Show - 01 [1080p]', parts('[Group] Pipeline Show - 01 [1080p]'))
  assert.equal(named.archive.name, '[Group] Pipeline Show - 01 [1080p]')
  assert.equal(named.archive.bytes, 500 * MiB)
  const row = nzbRow(31, '[Group] Pipeline Show - 01 [1080p]', 500 * MiB)
  assert.equal(nzbDeliveryInspection(row, pipeline, { manifest: named }).verdict, 'accepted')
  const run = await screen([row], pipeline, v2, { [row.guid]: named })
  assert.deepEqual(run.screened.result.item.nzbSelection, { source: 'archive', files: [], archive: true })
  assert.deepEqual(nzbSelectionByNames(named, { archive: true }), [0, 1, 2])
  for (const stem of ['a8f3c1e0b77d4e2f', '[Group] Pipeline Show (01-12) [1080p]', '[Group] Pipeline Show - 02 [1080p]']) {
    assert.equal(nzbDeliveryInspection(row, pipeline, { manifest: post('[Group] Pipeline Show - 01 [1080p]', parts(stem)) }).verdict, 'unproven', stem)
  }
})

await ok('guards: a dangerous file refuses the post, and a selection the NZB does not hold trims nothing', async () => {
  const row = nzbRow(41, '[Group] Pipeline Show - 01 [1080p]', 500 * MiB)
  const unsafe = post(row.title, [['[Group] Pipeline Show - 01 [1080p].mkv', 500 * MiB], ['codec installer.exe', 2 * MiB]])
  const run = await screen([row], pipeline, v2, { [row.guid]: unsafe })
  assert.equal(run.screened.ok, false)
  assert.deepEqual(run.screened.attempts.map((a) => [a.reason, a.files.verdict]), [['unread_delivery_unverified', 'rejected']])
  const manifest = nzbManifestFromXml(xml)
  assert.equal(nzbSelectionByNames(manifest, { files: ['[YakuboEncodes] Cowboy Bebop - 04 [BD 1080p 10bit][x265 HEVC][Dual Audio 5.1].mkv'] }), null)
  assert.equal(nzbSelectionByNames(manifest, { files: [] }), null)
  assert.equal(nzbSelectionByNames(manifest, { archive: true }), null)
  assert.throws(() => trimNzb(xml, [999]), /nzb_selection_unmatched/)
  // PAR2 for one whole-post set (no file-named set) rides with any selection.
  const single = nzbManifest(parseNzb(postXml('P', [['a.mkv', 10], ['b.mkv', 10], ['P.par2', 1], ['P.vol0+1.par2', 1]])), { title: 'P' })
  assert.deepEqual(nzbSelectedFiles(single, [0]), [0, 2, 3])
})

await ok('a walk the size preference ended with no torrent held falls back to Usenet under v2; an attempt\'s hold still waits', async () => {
  const remux = nzbRow(51, '[Remux] Pipeline Show - 01 [BD 1080p Remux]', 6 * GiB)
  const manifest = post(remux.title, [['[Remux] Pipeline Show - 01 [BD 1080p Remux].mkv', 6 * GiB]])
  const fallback = (walk, ledger) => screenNzbFallback({ walk, items: [remux], target: pipeline, settings, ledger, confirmExists: exists,
    fetchNzbManifest: async () => manifest })
  const exhausted = { ok: false, reason: 'over_size_band', sizeBandHold: null, attempts: [] }
  assert.equal(await fallback(exhausted, v1), null, 'v1: a size ending never reached Usenet')
  const screened = await fallback(exhausted, v2)
  assert.equal(screened.ok, true)
  assert.equal(screened.result.item.guid, remux.guid)
  assert.equal(await fallback({ ...exhausted, sizeBandHold: 'attempt' }, v2), null, 'an in-band torrent the next poll may still deliver')
})

await ok('size orders only: an unmeasured selection keeps the post\'s outcome, and a measured big pack is still taken after the re-pick', async () => {
  // An archive set whose parts state no bytes is proven by its name but cannot be measured.
  const row = nzbRow(61, '[Group] Pipeline Show - 01 [1080p]', 500 * MiB)
  const unsized = post(row.title, [[`${row.title}.part1.rar`, 0], [`${row.title}.part2.rar`, 0]])
  const policy = { version: 'selected-files-size-v1', ceiling: 'standard', units: 'binary', episodeMinutes: 24, ceilingBytesPerEpisode: 1, pending: true }
  const run = async (ledger) => {
    const picked = await pickAcceptableRelease([row], pipeline, settings, ledger)
    const initialResult = { ...picked, pick: { ...picked.pick, selectedFilesSize: policy } }
    return screenNzbDelivery({ items: [row], target: pipeline, settings, initialResult, ledger, confirmExists: exists, fetchNzbManifest: async () => unsized })
  }
  const ordered = await run({ ...v2, sizeOrdersOnly: true })
  assert.deepEqual(ordered.attempts.map((a) => [a.reason, a.selectedFilesSize?.status]), [['nzb_delivery', 'unmeasured']])
  const refusing = await run(v2)
  assert.deepEqual(refusing.attempts[0] && [refusing.attempts[0].reason, refusing.attempts[0].selectedFilesSize?.status], ['over_size_band', 'unmeasured'])
  // The measured heavy pack of the check above: refused once for its measured episode, then re-picked from the one pool and taken.
  const names = Array.from({ length: 12 }, (_, i) => `[Group] Pipeline Show - ${String(i + 1).padStart(2, '0')} [1080p].mkv`)
  const heavy = nzbRow(62, '[Group] Pipeline Show (01-12) [1080p] [Batch]', 4.8 * GiB, { isBatch: true })
  const heavyRun = await screen([heavy], pipeline, { ...v2, sizeOrdersOnly: true },
    { [heavy.guid]: post(heavy.title, names.map((name, i) => [name, i === 0 ? 3 * GiB : Math.round(1.8 * GiB / 11)])) })
  assert.equal(heavyRun.screened.ok, true)
  assert.deepEqual(heavyRun.screened.attempts.map((a) => a.reason), ['over_size_band', 'nzb_delivery'])
  assert.deepEqual(heavyRun.screened.result.item.nzbSelection.files, [names[0]])
})

await ok('merged profile: v44\'s dead-hash lookups and the files screen together; v44 alone keeps the v2 screen', async () => {
  const merged = USENET_FALLBACK_PROFILES[MERGED_PROFILE]
  assert.equal(merged, NZB_FALLBACK_DEAD_HASH_FILES_VERSION)
  assert.equal(usenetFallbackDeadHashLookups(MERGED_PROFILE), true)
  assert.equal(strictUsenetFallbackLedger({}, merged).usenetFileProof, true)
  assert.equal(usenetFallbackDeadHashLookups('all_content_verified_selection_v44'), true)
  assert.equal(strictUsenetFallbackLedger({}, USENET_FALLBACK_PROFILES.all_content_verified_selection_v44).usenetFileProof, undefined)
  assert.equal(usenetFallbackDeadHashLookups('all_content_verified_selection_v36'), false)
})

await ok('strict benchmark: v36 records the files screen and replays it from receipts; v28 replays v1 unchanged', async () => {
  assert.equal(USENET_FALLBACK_PROFILES.all_content_verified_selection_v36, NZB_FALLBACK_FILES_VERSION)
  assert.equal(USENET_FALLBACK_PROFILES.all_content_verified_selection_v28, NZB_FALLBACK_VERSION)
  const binding = { strictTransportVersion: 'strict-autograb-transport-v11', cascadeRunId: 'files-selftest', notBefore: '2026-10-30T00:00:00.000Z' }
  const nyaa = createNyaaExistenceChecker({ binding, now: () => Date.parse('2026-10-30T01:00:00.000Z'), request: async () => ({ status: 200 }) })
  const torrent = { title: '[Remux] Pipeline Show - 01 [BD 1080p Remux]', infoHash: '7'.repeat(40), host: 'nyaa', guid: 'https://nyaa.si/view/7',
    link: 'https://nyaa.si/download/7.torrent', kind: 'torrent', trusted: true, seeders: 0, size: String(6 * GiB) }
  const nzb = { ...torrent, kind: 'nzb', host: 'animetosho', guid: 'nzb:https://nyaa.si/view/7', link: 'https://feed.animetosho.net/nzb/7',
    seeders: null, trusted: false, sourceNyaaUrl: torrent.guid }
  const record = JSON.stringify({ id: 9007, title: torrent.title, torrent_name: torrent.title, info_hash: torrent.infoHash,
    files: [{ filename: '[Remux] Pipeline Show - 01 [BD 1080p Remux].mkv', size: 6 * GiB }] })
  const fetchImpl = async (url) => ({ status: 200, url, body: null, arrayBuffer: async () => new TextEncoder().encode(record).buffer })
  const walk = { ok: false, reason: 'candidate_pool_exhausted', sizeBandHold: null, attempts: [{ reason: 'dead_swarm', result: { item: torrent } }] }
  const strict = { ...settings, usenet: { ...settings.usenet, enabled: false } }
  const base = { isSeenHash: () => false, isClaimed: () => false, packSizeBySelectedFiles: true }
  const replayWalk = usenetFallbackWalk({ reason: walk.reason, attempts: [{ reason: 'dead_swarm', infoHash: torrent.infoHash }] })
  for (const [profile, certified] of [['all_content_verified_selection_v36', true], [MERGED_PROFILE, true], ['all_content_verified_selection_v28', false]]) {
    // The merged profile's record is v2's shape (the dead hashes it asked about; none here, the pool holds the NZB).
    const deadHashes = usenetFallbackDeadHashLookups(profile) ? [] : null
    const ran = await runUsenetFallback({ walk, items: [torrent, nzb], target: pipeline, settings: strict, ledger: base, confirmExists: nyaa, fetchImpl,
      fullPoolResult: { ok: false }, deadHashes, screenVersion: USENET_FALLBACK_PROFILES[profile] })
    assert.equal(ran.screenVersion, USENET_FALLBACK_PROFILES[profile])
    assert.equal(Array.isArray(ran.addedNzbRows), deadHashes !== null, profile)
    assert.equal(ran.certification.verdict === 'certified', certified, profile)
    if (certified) {
      assert.deepEqual(ran.screen.attempts.map((a) => [a.reason, a.files?.source, a.files?.selected]),
        [['nzb_delivery', 'listed', ['[Remux] Pipeline Show - 01 [BD 1080p Remux].mkv']]])
    } else {
      assert.equal(ran.screen, null, 'v1 never picks an oversized NZB')
    }
    const pool = [torrent, nzb].map((item) => { const copy = { ...item }; delete copy.sourceNyaaUrl; return copy })
    const replayed = await replayUsenetFallback({ record: ran, profileVersion: profile, items: pool, walk: replayWalk, target: pipeline, settings: strict,
      ledger: { ...base, scrapeSeeders: async () => { throw new Error('no scrape') } }, fullPoolResult: { ok: false }, binding })
    assert.deepEqual(replayed.issues, [], profile)
  }
})

console.log(`usenet-file-proof: ${checks} checks passed`)
