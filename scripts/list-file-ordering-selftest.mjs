/**
 * End-to-end & parity selftest for p4-4-14: pure client-side ordering and AutoGrab picking from `/anime/anilist/{id}/{ep}.list.json`,
 * with graceful 404 fallback to `.rank.json` / `POST /rank` during the server rollout (`p4-4-13`).
 *
 * Verifies:
 *  1. Ordering `.list.json` rows in the app across preferences: resolution (1080p/720p/480p/Any + relaxation), dub/sub &
 *     audioLanguage & subtitleLanguage & foreign promotion, preferred/pinned/last-used group + release-line continuity,
 *     trusted vs untrusted ('allow' / 'last' / 'never' + trustedGroups + curated best 1-2 seeder rule under 'allow'),
 *     autoGrabSize cap (oversized curated yields when in-band exists; taken when sole option + 'Too big to auto-download' label),
 *     Usenet on/off & preferDelivery & usenetHeld, excluded hashes & deleted existence & dangerous files & private-tracker-only,
 *     upscale reading (hdSource: 'upscale' + NAMED_UPSCALE), adult blocking, and hand seeder checks.
 *  2. Release modal (`loadRankedModal`) re-orders locally on preference/resolution changes from cached `.list.json` with ZERO
 *     `POST /rank` calls, revalidates with `If-None-Match` / `304 Not Modified` on Refresh (`fresh: true`), and falls back cleanly
 *     to `.rank.json` / `POST /rank` when `.list.json` returns 404 or when show search overrides exist.
 *  3. AutoGrab (`chooseListFileDownload` + `downloadFromChoice` + `rankedDeliveryFor`) picks directly from `.list.json` with ZERO
 *     `POST /rank` calls and ZERO network calls outside the release index URL.
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/list-file-ordering-selftest.mjs
 */
import assert from 'node:assert/strict'
import { createReleaseIndexClient, listFilePath, LIST_FILE_CACHE_TTL_MS } from '../common/modules/seasonal/grab/releaseIndexClient.js'
import { loadRankedModal } from '../common/modules/seasonal/grab/rankedModal.js'
import { listInOrder, downloadFromChoice } from '../common/modules/seasonal/grab/orderedList.js'
import { orderListFile, chooseListFileDownload, hasSearchOverrides } from '../common/modules/seasonal/grab/listOrderRules.js'
import { rankedDeliveryFor, foreignOnlyMatches } from '../common/modules/seasonal/grab/servedDelivery.js'
import { servedChoiceFor } from '../common/modules/seasonal/grab/servedChoiceCore.js'
import { rankPrefsFor } from '../common/modules/seasonal/grab/rankPrefs.js'
import { DEFAULT_SEASONAL } from '../common/modules/seasonal/defaults.js'
import { defaults as appDefaults } from '../common/modules/util.js'

function viewerOf ({ anilistId, seasonal = {}, app = {}, resolution = null, lastUsed = null, lastSelected = null, excludeHashes = [], userInitiated = false, checks = {}, now = Date.now() }) {
  const { lastUsed: used, lastSelected: selected, excludeHashes: left, userInitiated: byHand, ...settings } = rankPrefsFor({ anilistId, seasonal, app, resolution, lastUsed, lastSelected, excludeHashes, userInitiated })
  return {
    settings,
    lastUsed: used ? { group: used.group, ...(used.resolution ? { resolution: used.resolution } : {}), ...(used.bytesPerEpisode ? { bytesPerEpisode: used.bytesPerEpisode } : {}) } : null,
    lastSelected: selected?.hash ?? null,
    excludeHashes: left || [],
    seederChecks: checks && typeof checks === 'object' ? checks : {},
    userInitiated: byHand === true,
    now
  }
}
function orderedList (file, viewer, order = orderListFile) {
  let made = null
  try { made = order(file, viewer) } catch { made = null }
  return made ? listInOrder(file, made) : null
}
function chosenDownload (file, viewer, choose = chooseListFileDownload) {
  let made = null
  try { made = choose(file, viewer) } catch { made = null }
  return made ? downloadFromChoice(file, made) : null
}

const hex = (c) => c.repeat(40)
const PROFILE = rankPrefsFor({ anilistId: 990001, seasonal: DEFAULT_SEASONAL, app: appDefaults })

function makeRow (c, title, extra = {}) {
  const hash = hex(c)
  const group = extra.group ?? (/^\s*\[([^\]]+)\]/.exec(title)?.[1] || '')
  return {
    key: extra.kind === 'nzb' ? `nzb:animetosho:${c}` : `torrent:${hash}`,
    copyKey: extra.copyKey ?? `torrent:${title.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
    hash: extra.kind === 'nzb' ? (extra.hash ?? hash) : hash,
    title,
    displayName: title,
    kind: extra.kind || 'torrent',
    link: extra.link !== undefined ? extra.link : (extra.kind === 'nzb' ? null : `https://nyaa.si/download/${c.charCodeAt(0)}.torrent`),
    pageUrl: extra.pageUrl !== undefined ? extra.pageUrl : (extra.kind === 'nzb' ? null : `https://nyaa.si/view/${c.charCodeAt(0)}`),
    host: extra.kind === 'nzb' ? 'animetosho' : 'nyaa',
    size: extra.size ?? 1_300_000_000,
    episodesCovered: extra.episodesCovered ?? 1,
    seeders: extra.seeders !== undefined ? extra.seeders : 40,
    uploaded: extra.uploaded ?? '2026-11-10T12:00:00.000Z',
    group,
    groupName: group,
    trusted: extra.trusted ?? true,
    trustedBy: extra.trustedBy !== undefined ? extra.trustedBy : (extra.trusted === false ? null : 'nyaa'),
    seadex: extra.seadex ?? false,
    seadexBest: extra.seadexBest ?? false,
    remake: extra.remake ?? false,
    rawDisc: extra.rawDisc ?? false,
    wideSection: extra.wideSection ?? (extra.kind === 'nzb' ? 'usenet' : 'recommended'),
    labels: extra.labels ?? [],
    terms: [],
    cardType: 'default',
    crown: null,
    ladderSection: null,
    judged: {
      title,
      size: extra.size ?? 1_300_000_000,
      episodesCovered: extra.episodesCovered ?? 1,
      batch: (extra.episodesCovered ?? 1) > 1,
      seadex: extra.seadex ?? false,
      seadexBest: extra.seadexBest ?? false,
      possibleMatch: extra.possibleReason != null,
      fallbackLanguage: extra.language?.foreign === true,
      parseObject: { release_group: group, file_name: title, ...(extra.animeSeason ? { anime_season: extra.animeSeason } : {}) },
      ...(extra.hdSource ? { hdSource: extra.hdSource } : {}),
      ...(extra.isFansub ? { isFansub: true } : {})
    },
    ...(extra.language ? { language: extra.language } : {}),
    ...(extra.possibleReason ? { possibleReason: extra.possibleReason } : {}),
    ...(extra.nzb ? { nzb: extra.nzb } : {}),
    ...(extra.nzbSelectedFiles ? { nzbSelectedFiles: extra.nzbSelectedFiles } : {}),
    ...(extra.delivery ? { delivery: extra.delivery } : {}),
    ...(extra.adult ? { adult: true } : {}),
    ...(extra.hdSource ? { hdSource: extra.hdSource } : {})
  }
}

/** Realistic v2 `.list.json` fixture mirroring anime-release-index `listFileOf`. */
function buildFixtureFile () {
  const rA = makeRow('a', '[SubsPlease] Kessoku Fixture - 01 (1080p) [A1B2C3D4].mkv', {
    size: 1_350_000_000, seeders: 120, trusted: true, trustedBy: 'nyaa',
    delivery: { selectedFiles: [{ index: 0, path: '[SubsPlease] Kessoku Fixture - 01 (1080p) [A1B2C3D4].mkv' }], wantedEpisodes: [1] }
  })
  const rB = makeRow('b', '[Erai-raws] Kessoku Fixture - 01 [1080p CR WEB-DL AVC AAC][MultiSub].mkv', {
    size: 1_300_000_000, seeders: 45, trusted: true, trustedBy: 'nyaa'
  })
  const rC = makeRow('c', '[SubsPlease] Kessoku Fixture - 01 (720p) [C9D0E1F2].mkv', {
    size: 700_000_000, seeders: 35, trusted: true, trustedBy: 'nyaa'
  })
  const rD = makeRow('d', '[Commie] Kessoku Fixture - 01 [BD 1080p FLAC][Dual Audio].mkv', {
    size: 2_800_000_000, seeders: 25, trusted: true, trustedBy: 'seadex', seadex: true, seadexBest: true, isFansub: true
  })
  const rE = makeRow('e', '[ASW] Kessoku Fixture - 01 [1080p HEVC][Mini].mkv', {
    size: 380_000_000, seeders: 50, trusted: false, trustedBy: null
  })
  const rF = makeRow('f', '[PTFansub] Kessoku Fixture - 01 [1080p][PT-BR].mkv', {
    size: 1_100_000_000, seeders: 18, trusted: false, trustedBy: null,
    wideSection: 'foreign', language: { foreign: true, label: 'Portuguese' }
  })
  const rG = makeRow('7', '[DeadGrp] Kessoku Fixture - 01 (1080p).mkv', {
    size: 1_200_000_000, seeders: 0, trusted: true, trustedBy: 'nyaa', wideSection: 'unseeded'
  })
  const rNzb = makeRow('1', '[SubsPlease] Kessoku Fixture - 01 (1080p)', {
    kind: 'nzb', hash: hex('a'), seeders: null, trusted: true, trustedBy: 'nyaa',
    nzb: { indexer: 'animetosho', id: '424242' },
    nzbSelectedFiles: [{ index: 0, path: '[SubsPlease] Kessoku Fixture - 01 (1080p).mkv' }],
    wideSection: 'usenet'
  })
  const rAdult = makeRow('9', '[SukebeiGrp] Kessoku Fixture - 01 (1080p).mkv', {
    size: 1_000_000_000, seeders: 80, trusted: false, trustedBy: null, adult: true,
    pageUrl: 'https://sukebei.nyaa.si/view/999', link: 'https://sukebei.nyaa.si/download/999.torrent'
  })

  const releases = [rA, rB, rC, rD, rE, rF, rG, rNzb, rAdult]
  const proofs = {
    [`${hex('a')}|1`]: { verification: { verdict: 'verified' }, files: [{ index: 0, path: rA.title }] },
    [`${hex('b')}|1`]: { verification: { verdict: 'verified' }, files: [{ index: 0, path: rB.title }] },
    [`${hex('c')}|1`]: { verification: { verdict: 'verified' }, files: [{ index: 0, path: rC.title }] },
    [`${hex('d')}|1`]: { verification: { verdict: 'verified' }, files: [{ index: 0, path: rD.title }] },
    [`${hex('e')}|1`]: { verification: { verdict: 'verified' }, files: [{ index: 0, path: rE.title }] }
  }
  const facts = {
    [hex('a')]: { seeders: 120, trusted: true, swarm: { status: 'measured_live', ownTrackerZero: false, asked: true } },
    [hex('b')]: { seeders: 45, trusted: true, swarm: { status: 'measured_live', ownTrackerZero: false, asked: true } },
    [hex('c')]: { seeders: 35, trusted: true, swarm: { status: 'measured_live', ownTrackerZero: false, asked: true } },
    [hex('d')]: { seeders: 25, trusted: true, swarm: { status: 'measured_live', ownTrackerZero: false, asked: true } },
    [hex('e')]: { seeders: 50, trusted: false, swarm: { status: 'measured_live', ownTrackerZero: false, asked: true } },
    [hex('7')]: { seeders: 0, trusted: true, swarm: { status: 'measured_zero', ownTrackerZero: true, asked: true } },
    [hex('9')]: { seeders: 80, trusted: false, adultCopy: true, swarm: { status: 'measured_live', ownTrackerZero: false, asked: true } }
  }
  return {
    v: 2,
    anilistId: 990001,
    episode: 1,
    commit: 'f'.repeat(40),
    madeAt: '2026-11-12T12:00:00.000Z',
    profile: PROFILE,
    releases,
    default: {
      sections: { recommended: [3, 0, 1, 4], usenet: [7], private: [], foreign: [5], possible: [], unseeded: [6], unconfirmed: [], raw: [3, 0, 1, 4, 7, 5, 6] },
      rows: { 0: { cardType: 'best', crown: 'best', labels: [{ text: 'Best', cls: 'chip-good' }] } },
      pick: { btih: hex('a'), pass: true, unknownSwarm: false, reason: null, name: rA.title, selectedFiles: [{ index: 0, path: rA.title }] },
      pickIndex: 0,
      autoplay: rA.key,
      autoplayIndex: 0,
      hiddenRevisions: 0,
      resolution: { relaxed: false, matched: 4, wanted: '1080' }
    },
    target: { anilistId: 990001, nextEpisode: 1, episodes: 12, duration: 24, format: 'TV', seasonHint: 1, isAdult: false, genres: [] },
    downloadTarget: { anilistId: 990001, nextEpisode: 1, episodes: 12, duration: 24, format: 'TV', seasonHint: 1, isAdult: false, genres: [] },
    downloadRows: [rA, rB, rC, rD, rE, rG],
    resolutions: ['1080', '720', '480', ''],
    downloadRowsBy: { 720: [2, 0, 1], 480: [2], '': [0, 1, 2, 3, 4] },
    proofs,
    existence: { [hex('a')]: 'present', [hex('b')]: 'present', [hex('c')]: 'present', [hex('d')]: 'present', [hex('e')]: 'present' },
    facts,
    walk: { walked: { hash: hex('a'), file: rA.title }, unproven: [], verified: [hex('a'), hex('b'), hex('c'), hex('d'), hex('e')] },
    answer: { rows: [{ btih: hex('a'), name: rA.title }], pass: true, unknownSwarm: false, reason: null, usenetAnswer: rNzb, usenetHeld: false, privatelyAvailable: [] },
    outside: { stale: [], usenet: [] },
    media: { dub: false }
  }
}

// ---------------------------------------------------------------- 1. Default profile fast-path
{
  const file = buildFixtureFile()
  const viewer = viewerOf({ anilistId: 990001, seasonal: DEFAULT_SEASONAL, app: appDefaults })
  const list = orderedList(file, viewer, orderListFile)
  assert.ok(list)
  assert.deepEqual(list.sections.recommended.map((r) => r.hash), [hex('d'), hex('a'), hex('b'), hex('e')], 'default profile preserves server default order verbatim')
  assert.equal(list.pick.btih, hex('a'))
  assert.equal(list.autoplay, file.releases[0].key)
  assert.ok(!list.sections.raw.some((r) => r.hash === hex('9')), 'adult row excluded when adult is none')
}

// ---------------------------------------------------------------- 2. Resolution switching & relaxation
{
  const file = buildFixtureFile()
  const v720 = viewerOf({ anilistId: 990001, seasonal: DEFAULT_SEASONAL, app: appDefaults, resolution: '720' })
  const l720 = orderedList(file, v720, orderListFile)
  assert.equal(l720.resolution.wanted, '720')
  assert.equal(l720.resolution.relaxed, true, 'only 1 row at 720p (<3), so relaxed to show all')
  assert.equal(l720.sections.recommended[0].hash, hex('d'), 'Curated Best stays ahead of 720p Best in lead order')
  assert.equal(l720.sections.recommended[1].hash, hex('c'), '720p SubsPlease crowned Best at 720p')
  assert.equal(l720.sections.recommended[1].cardType, 'best')
  const dl720 = chosenDownload(file, v720, chooseListFileDownload)
  assert.equal(dl720.pick.btih, hex('c'), 'AutoGrab at 720p picks the 720p release directly from downloadRowsBy[720]')
}

// ---------------------------------------------------------------- 3. Remembered group (lastUsed) + Pinned group + Blacklist
{
  const file = buildFixtureFile()
  const vLast = viewerOf({ anilistId: 990001, seasonal: DEFAULT_SEASONAL, app: appDefaults, lastUsed: { group: 'Erai-raws', resolution: '1080', episode: 1 } })
  const lLast = orderedList(file, vLast, orderListFile)
  assert.equal(lLast.sections.recommended[0].hash, hex('b'), 'lastUsed Erai-raws leads Recommended')
  assert.equal(lLast.sections.recommended[0].crown, 'lastUsed')
  assert.ok(lLast.sections.recommended[0].labels.some((l) => l.text === 'Last used'))
  // When the lastUsed group has a second release lower in the list, only the promoted `recent` row carries "Last used" (never two separate "Last used" chips).
  const dupFile = structuredClone(file)
  dupFile.releases.push({ ...dupFile.releases[1], key: `torrent:${hex('e')}`, hash: hex('e'), title: '[Erai-raws] Sample - 01 [1080p][AMZN].mkv', seeders: 15 })
  const lDupLast = orderedList(dupFile, vLast, orderListFile)
  const lastUsedMarked = lDupLast.sections.recommended.filter((r) => r.labels.some((l) => l.text === 'Last used'))
  assert.equal(lastUsedMarked.length, 1, 'only the single promoted recent row gets the Last used chip')
  assert.equal(lastUsedMarked[0].hash, hex('b'))
  const dlLast = chosenDownload(file, vLast, chooseListFileDownload)
  assert.equal(dlLast.pick.btih, hex('b'), 'AutoGrab honors lastUsed Erai-raws')

  const vBlack = viewerOf({ anilistId: 990001, seasonal: { ...DEFAULT_SEASONAL, blacklistGroups: ['SubsPlease', 'Commie'] }, app: appDefaults })
  const lBlack = orderedList(file, vBlack, orderListFile)
  assert.ok(!lBlack.sections.recommended.some((r) => r.group === 'SubsPlease' || r.group === 'Commie'), 'blacklisted groups removed from modal')
  const dlBlack = chosenDownload(file, vBlack, chooseListFileDownload)
  assert.equal(dlBlack.pick.btih, hex('b'), 'AutoGrab skips blacklisted SubsPlease/Commie and picks Erai-raws')
}

// ---------------------------------------------------------------- 4. Dub / Sub / Foreign language promotion
{
  const file = buildFixtureFile()
  const vDub = viewerOf({ anilistId: 990001, seasonal: DEFAULT_SEASONAL, app: { ...appDefaults, preferDubs: true, audioLanguage: 'eng' } })
  const lDub = orderedList(file, vDub, orderListFile)
  assert.equal(lDub.autoplay, file.releases[3].key, 'autoplay prefers Dual Audio release when preferDubs/eng is on')

  const vPor = viewerOf({ anilistId: 990001, seasonal: DEFAULT_SEASONAL, app: { ...appDefaults, subtitleLanguage: 'por' } })
  const lPor = orderedList(file, vPor, orderListFile)
  assert.ok(lPor.sections.recommended.some((r) => r.hash === hex('f')), 'Portuguese release promoted out of foreign for Portuguese subtitle viewer')
  assert.equal(lPor.sections.foreign.length, 0)
}

// ---------------------------------------------------------------- 5. Trusted vs Untrusted ('never' / 'last' / 'allow' + trustedGroups + p5-5-1)
{
  const file = buildFixtureFile()
  // 'never' untrusted refuses ASW even when ASW is lastUsed
  const vNever = viewerOf({ anilistId: 990001, seasonal: { ...DEFAULT_SEASONAL, untrustedDownloads: 'never' }, app: appDefaults, lastUsed: { group: 'ASW' } })
  const dlNever = chosenDownload(file, vNever, chooseListFileDownload)
  assert.notEqual(dlNever.pick.btih, hex('e'), 'untrusted ASW refused under untrustedDownloads: never')

  // Adding ASW to trustedGroups trusts it as 'group' (matches trusted-by.mjs & TorrentCard.svelte)
  const vTrusted = viewerOf({ anilistId: 990001, seasonal: { ...DEFAULT_SEASONAL, untrustedDownloads: 'never', trustedGroups: ['ASW'] }, app: appDefaults, lastUsed: { group: 'ASW' } })
  const lTrusted = orderedList(file, vTrusted, orderListFile)
  const aswRow = lTrusted.sections.recommended.find((r) => r.hash === hex('e'))
  assert.equal(aswRow.trusted, true)
  assert.equal(aswRow.trustedBy, 'group')
  const dlTrusted = chosenDownload(file, vTrusted, chooseListFileDownload)
  assert.equal(dlTrusted.pick.btih, hex('e'), 'ASW accepted once added to trustedGroups')

  // p5-5-1: Under 'allow' (no size cap), a curated best with 1-2 seeders yields to healthy download
  const thinFile = buildFixtureFile()
  thinFile.releases[3].seeders = 2
  thinFile.facts[hex('d')].seeders = 2
  const vAllow = viewerOf({ anilistId: 990001, seasonal: { ...DEFAULT_SEASONAL, untrustedDownloads: 'allow', autoGrabSize: '' }, app: appDefaults })
  const dlAllow = chosenDownload(thinFile, vAllow, chooseListFileDownload)
  assert.notEqual(dlAllow.pick.btih, hex('d'), 'under allow, 2-seeder curated best gives way to healthy release')
}

// ---------------------------------------------------------------- 6. AutoGrab size cap (p4-4-6: oversized curated yields when in-band exists; taken when sole option)
{
  const file = buildFixtureFile()
  // Default standard (<=1500MB): Commie is 2800MB (oversized), SubsPlease is 1350MB (in-band)
  const vStd = viewerOf({ anilistId: 990001, seasonal: { ...DEFAULT_SEASONAL, autoGrabSize: 'standard' }, app: appDefaults, excludeHashes: [] })
  const dlStd = chosenDownload(file, vStd, chooseListFileDownload)
  assert.equal(dlStd.pick.btih, hex('a'), 'oversized curated (2.8 GB) yields to in-band SubsPlease (1.35 GB)')

  // Modal marks oversized curated with 'Too big to auto-download' label while keeping it in Recommended
  const lStd = orderedList(file, { ...vStd, lastUsed: { group: 'Other' } }, orderListFile)
  const commieCard = lStd.sections.recommended.find((r) => r.hash === hex('d'))
  assert.ok(commieCard.labels.some((l) => l.text === 'Too big to auto-download'), 'modal shows Too big to auto-download chip on oversized curated row')

  // When oversized curated is the ONLY deliverable copy, AutoGrab STILL takes it!
  const dlOnlyCurated = chosenDownload(file, viewerOf({
    anilistId: 990001,
    seasonal: { ...DEFAULT_SEASONAL, autoGrabSize: 'standard' },
    app: appDefaults,
    excludeHashes: [hex('a'), hex('b'), hex('c'), hex('e')]
  }), chooseListFileDownload)
  assert.equal(dlOnlyCurated.pick.btih, hex('d'), 'oversized curated IS taken when it is the only deliverable copy')
}

// ---------------------------------------------------------------- 7. Usenet on/off, preferDelivery, usenetHeld
{
  const file = buildFixtureFile()
  const vUsenetPref = viewerOf({
    anilistId: 990001,
    seasonal: { ...DEFAULT_SEASONAL, usenet: { enabled: true, preferDelivery: 'usenet' } },
    app: appDefaults
  })
  const dlUsenet = chosenDownload(file, vUsenetPref, chooseListFileDownload)
  assert.equal(dlUsenet.pick.kind, 'nzb')
  assert.equal(dlUsenet.pick.via, 'usenet')
  assert.deepEqual(dlUsenet.pick.nzb, { indexer: 'animetosho', id: '424242' })

  // All torrents excluded, Usenet off -> usenetHeld: true
  const vHeld = viewerOf({
    anilistId: 990001,
    seasonal: { ...DEFAULT_SEASONAL, usenet: { enabled: false, preferDelivery: 'auto' } },
    app: appDefaults,
    excludeHashes: [hex('a'), hex('b'), hex('c'), hex('d'), hex('e')]
  })
  const dlHeld = chosenDownload(file, vHeld, chooseListFileDownload)
  assert.equal(dlHeld.pick.btih, null)
  assert.equal(dlHeld.pick.usenetHeld, true, 'signals usenetHeld when only Usenet post remains and Usenet is off')
}

// ---------------------------------------------------------------- 8. Upscale reading (hdSource: 'upscale' + NAMED_UPSCALE)
{
  const upFile = {
    v: 2,
    anilistId: 20,
    episode: 1,
    releases: [
      makeRow('a', '[AIUpscale] Naruto - 01 [1080p AI Upscaled].mkv', { seeders: 90 }),
      makeRow('b', '[OldDVD] Naruto - 01 [DVD 480p].mkv', { seeders: 30, hdSource: 'upscale' }),
      makeRow('c', '[WebRip] Naruto - 01 [1080p WEB-DL].mkv', { seeders: 50 })
    ],
    target: { anilistId: 20, nextEpisode: 1, episodes: 220, duration: 24, format: 'TV', isAdult: false, genres: [] }
  }
  const v = viewerOf({ anilistId: 20, seasonal: { ...DEFAULT_SEASONAL, resolution: '1080' }, app: appDefaults })
  const list = orderedList(upFile, v, orderListFile)
  assert.equal(list.sections.recommended[0].hash, hex('b'), 'native SD DVD copy outranks upscaled 1080p on an upscale show')
  assert.equal(list.sections.recommended[list.sections.recommended.length - 1].hash, hex('a'), 'NAMED_UPSCALE row ranked behind real releases')
}

// ---------------------------------------------------------------- 9. Adult blocking & hand seeder checks
{
  const adultFile = buildFixtureFile()
  adultFile.target.isAdult = true
  const vNone = viewerOf({ anilistId: 990001, seasonal: DEFAULT_SEASONAL, app: { ...appDefaults, adult: 'none' } })
  const lBlocked = orderedList(adultFile, vNone, orderListFile)
  assert.equal(lBlocked.adultBlocked, true)
  assert.equal(lBlocked.sections.recommended.length, 0)
  assert.equal(lBlocked.pick.reason, 'adult_blocked')

  // Hand seeder check revives dead row into Recommended
  const liveFile = buildFixtureFile()
  const now = Date.parse('2026-11-12T12:00:00Z')
  const vCheck = viewerOf({ anilistId: 990001, seasonal: DEFAULT_SEASONAL, app: appDefaults, checks: { [hex('7')]: { seeders: 25, at: now - 1000 } }, now })
  const lCheck = orderedList(liveFile, vCheck, orderListFile)
  assert.ok(lCheck.sections.recommended.some((r) => r.hash === hex('7')), 'hand seeder check moves revived dead row into Recommended')
  assert.ok(!lCheck.sections.unseeded.some((r) => r.hash === hex('7')))
}

// ---------------------------------------------------------------- 10. Release modal caching, ETag 304, ZERO POST /rank, and 404 fallback
{
  const file = buildFixtureFile()
  let now = Date.parse('2026-11-12T12:00:00Z')
  let serveListFile = true
  const calls = []
  const etags = []
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    assert.equal(u.origin, 'https://index.test', 'ZERO network calls outside the release index URL')
    calls.push(`${init.method || 'GET'} ${u.pathname}`)
    if (u.pathname === listFilePath(990001, 1)) {
      const inm = init.headers?.['if-none-match'] || null
      etags.push(inm)
      if (!serveListFile) return new Response('{}', { status: 404 })
      if (inm === '"v2-etag-1"') return new Response(null, { status: 304, headers: { etag: '"v2-etag-1"' } })
      return new Response(JSON.stringify(file), { status: 200, headers: { 'content-type': 'application/json', etag: '"v2-etag-1"' } })
    }
    if (u.pathname === '/rank') {
      return new Response(JSON.stringify({
        sections: { recommended: [file.releases[1]], usenet: [], private: [], foreign: [], possible: [], unseeded: [], unconfirmed: [], raw: [file.releases[1]] },
        pick: { btih: hex('b'), pass: true, unknownSwarm: false, reason: null },
        autoplay: file.releases[1].key
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return new Response('{}', { status: 404 })
  }
  const client = createReleaseIndexClient({ base: 'https://index.test', fetch, now: () => now })

  // First open fetches `.list.json` once
  const first = await loadRankedModal({ client, anilistId: 990001, episode: 1, seasonal: DEFAULT_SEASONAL, app: appDefaults, now })
  assert.equal(first.status, 'ok')
  assert.equal(first.source, 'list')
  assert.deepEqual(calls, ['GET /anime/anilist/990001/1.list.json'], 'only .list.json fetched, ZERO POST /rank')

  // Switching resolution & lastUsed re-orders 100% locally from cached `.list.json` with ZERO network requests!
  const second = await loadRankedModal({ client, anilistId: 990001, episode: 1, resolution: '720', seasonal: DEFAULT_SEASONAL, app: appDefaults, lastUsed: { group: 'Erai-raws' }, now })
  assert.equal(second.status, 'ok')
  assert.equal(second.source, 'list')
  assert.equal(second.view.results[0].hash, hex('b'), 're-ordered locally for Erai-raws')
  assert.equal(calls.length, 1, 'ZERO additional network requests on preference/resolution switch')

  // Refresh (`fresh: true`) sends If-None-Match and honors 304 Not Modified
  const refreshed = await loadRankedModal({ client, anilistId: 990001, episode: 1, seasonal: DEFAULT_SEASONAL, app: appDefaults, fresh: true, now })
  assert.equal(refreshed.status, 'ok')
  assert.equal(calls.length, 2)
  assert.equal(etags[1], '"v2-etag-1"', 'conditional revalidation sent cached ETag')

  // Expiry past LIST_FILE_CACHE_TTL_MS revalidates cleanly
  now += LIST_FILE_CACHE_TTL_MS + 1000
  await loadRankedModal({ client, anilistId: 990001, episode: 1, seasonal: DEFAULT_SEASONAL, app: appDefaults, now })
  assert.equal(calls.length, 3)

  // servedChoiceFor reads `.list.json` delivery directly without POST /rank
  const choice = await servedChoiceFor({ anilistId: 990001, episode: 1, hash: hex('a') }, { client })
  assert.deepEqual(choice?.episodes, [1])
  assert.equal(calls.length, 3, 'servedChoiceFor used cached .list.json with zero extra requests')

  // Show search overrides (titleOverrides) fall back cleanly to POST /rank
  assert.equal(hasSearchOverrides({ show: { titleOverrides: ['Alt Title'] } }), true)
  assert.equal(hasSearchOverrides({ show: { preferredGroup: 'Commie' } }), false)
  const over = await loadRankedModal({ client, anilistId: 990001, episode: 1, seasonal: { ...DEFAULT_SEASONAL, perShow: { 990001: { titleOverrides: ['Alt Title'] } } }, app: appDefaults, now })
  assert.equal(over.status, 'ok')
  assert.equal(over.source, 'rank', 'show titleOverrides fall back to POST /rank')

  // 404 on `.list.json` (unconverted episode during p4-4-13 rollout) falls back cleanly to `.rank.json` / `POST /rank`
  serveListFile = false
  client.forget({ anilistId: 990001, nextEpisode: 1 })
  const fallback = await loadRankedModal({ client, anilistId: 990001, episode: 1, seasonal: DEFAULT_SEASONAL, app: appDefaults, now })
  assert.equal(fallback.status, 'ok')
  assert.equal(fallback.source, 'rank', '404 .list.json falls back cleanly to POST /rank')
  assert.equal(fallback.view.results[0].hash, hex('b'))

  // rankedDeliveryFor consumes locally chosen `.list.json` download seamlessly
  const dlBody = chosenDownload(file, viewerOf({ anilistId: 990001, seasonal: DEFAULT_SEASONAL, app: appDefaults, lastUsed: { group: 'Erai-raws' } }), chooseListFileDownload)
  const taken = rankedDeliveryFor({ body: dlBody, answer: null, rows: [], allowAdult: false })
  assert.equal(taken.decision, 'take')
  assert.equal(taken.item.infoHash, hex('b'))
  assert.deepEqual(taken.selectedFiles, [{ index: 0, path: file.releases[1].title }])

  // foreign_only detection works through chosenDownload -> foreignOnlyMatches
  const foreignOnlyFile = { ...buildFixtureFile(), default: null, releases: [file.releases[5]], downloadRows: [], answer: { reason: 'foreign_only' } }
  const dlForeign = chosenDownload(foreignOnlyFile, viewerOf({ anilistId: 990001, seasonal: DEFAULT_SEASONAL, app: appDefaults }), chooseListFileDownload)
  assert.equal(dlForeign.pick.reason, 'foreign_only')
  assert.equal(foreignOnlyMatches({ body: dlForeign })?.length, 1)
}

// ---------------------------------------------------------------- 11. Real-server `.list.json` schema parity (Blockers 1-6 + polish 7-11)
{
  // Blocker 1: `mediaIsAdult` / `mediaGenres` on real server `file.target` / `file.downloadTarget`
  {
    const base = buildFixtureFile()
    const serverAdultFile = {
      ...base,
      target: { anilistId: 990001, nextEpisode: 1, episodes: 12, duration: 24, format: 'TV', seasonHint: 1, mediaIsAdult: true, mediaGenres: ['Hentai'] },
      downloadTarget: { anilistId: 990001, nextEpisode: 1, episodes: 12, duration: 24, format: 'TV', seasonHint: 1, mediaIsAdult: true, mediaGenres: ['Hentai'] }
    }
    const vNone = viewerOf({ anilistId: 990001, seasonal: DEFAULT_SEASONAL, app: { ...appDefaults, adult: 'none' } })
    const blockedList = orderedList(serverAdultFile, vNone, orderListFile)
    assert.equal(blockedList.adultBlocked, true, 'Blocker 1: mediaIsAdult blocks orderListFile under adult=none')
    assert.equal(blockedList.sections.recommended.length, 0)
    assert.equal(blockedList.pick.reason, 'adult_blocked')

    const blockedDl = chosenDownload(serverAdultFile, vNone, chooseListFileDownload)
    assert.equal(blockedDl.pick.btih, null)
    assert.equal(blockedDl.pick.reason, 'adult_blocked', 'Blocker 1: mediaIsAdult blocks chooseListFileDownload under adult=none')

    const vHentai = viewerOf({ anilistId: 990001, seasonal: DEFAULT_SEASONAL, app: { ...appDefaults, adult: 'hentai' } })
    const allowedList = orderedList(serverAdultFile, vHentai, orderListFile)
    assert.notEqual(allowedList.adultBlocked, true, 'Blocker 1: adult=hentai allows mediaIsAdult show')
    assert.ok(allowedList.sections.recommended.length > 0)
    const allowedDl = chosenDownload(serverAdultFile, vHentai, chooseListFileDownload)
    assert.ok(allowedDl.pick.btih, 'Blocker 1: adult=hentai allows AutoGrab on mediaIsAdult show')
  }

  // Blocker 2: `downloadFromChoice` preserves full served `choice.pickRow` ahead of raw `cascadeItems` (`infoHash`),
  // normalizes `hash` on remaining `cleanRows`, and preserves `episodesCovered`/`group`/`pageUrl`/`link`/`stale` for `servedDelivery.js`
  {
    const base = buildFixtureFile()
    const fullPackRow = makeRow('2', '[SubsPlease] Pack Fixture (01-12) (1080p).mkv', {
      size: 14_400_000_000,
      episodesCovered: 12,
      seeders: 60,
      trusted: true,
      trustedBy: 'tracker',
      pageUrl: 'https://nyaa.si/view/777777',
      link: 'https://nyaa.si/download/777777.torrent'
    })
    const rawCascadePick = {
      infoHash: hex('2').toUpperCase(),
      title: fullPackRow.title,
      size: fullPackRow.size,
      seeders: 0 // raw cascadeItem lacks served metadata & hash
    }
    const rawCascadeOther = {
      infoHash: hex('3'),
      title: '[Erai-raws] Pack Fixture - 01 (1080p).mkv',
      size: 1_300_000_000,
      seeders: 25
    }
    const cascadeFile = {
      ...base,
      default: null,
      releases: [fullPackRow],
      downloadRows: [rawCascadePick, rawCascadeOther],
      proofs: {
        [`${hex('2')}|1`]: { verification: { verdict: 'verified' }, files: [{ index: 0, path: '[SubsPlease] Pack Fixture - 01 (1080p).mkv' }] },
        [`${hex('3')}|1`]: { verification: { verdict: 'verified' }, files: [{ index: 0, path: '[Erai-raws] Pack Fixture - 01 (1080p).mkv' }] }
      },
      facts: {
        [hex('2')]: { seeders: 60, trusted: true, swarm: { status: 'measured_live', ownTrackerZero: false, asked: true } },
        [hex('3')]: { seeders: 25, trusted: true, swarm: { status: 'measured_live', ownTrackerZero: false, asked: true } }
      },
      existence: { [hex('2')]: 'present', [hex('3')]: 'present' }
    }
    const v = viewerOf({ anilistId: 990001, seasonal: DEFAULT_SEASONAL, app: appDefaults })
    const dlBody = chosenDownload(cascadeFile, v, chooseListFileDownload)
    assert.equal(dlBody.pick.btih, hex('2'))
    assert.equal(dlBody.sections.recommended.length, 2, 'Blocker 2: dedupes raw cascadeItem with same hash as pickRow')
    assert.equal(dlBody.sections.recommended[0].hash, hex('2'), 'Blocker 2: full served pickRow placed first with normalized hash')
    assert.equal(dlBody.sections.recommended[0].episodesCovered, 12, 'Blocker 2: full served pickRow retains episodesCovered')
    assert.equal(dlBody.sections.recommended[0].pageUrl, 'https://nyaa.si/view/777777')
    assert.equal(dlBody.sections.recommended[1].hash, hex('3'), 'Blocker 2: raw cascadeItem cleanRows normalized with hash')

    const taken = rankedDeliveryFor({ body: dlBody, answer: null, rows: [], allowAdult: false })
    assert.equal(taken.decision, 'take')
    assert.equal(taken.item.infoHash, hex('2'))
    assert.equal(taken.item.releaseGroup, 'SubsPlease', 'Blocker 2: servedDelivery reads group from served pickRow')
    assert.equal(taken.item.episodesCovered, 12, 'Blocker 2: servedDelivery reads episodesCovered from served pickRow')
    assert.equal(taken.item.nyaaUrl, 'https://nyaa.si/view/777777', 'Blocker 2: servedDelivery reads pageUrl from served pickRow')
    assert.equal(taken.item.link, 'https://nyaa.si/download/777777.torrent', 'Blocker 2: servedDelivery reads link from served pickRow')

    // Stale guard preserved when pickRow is stale
    const staleBody = downloadFromChoice(cascadeFile, {
      pick: 0,
      pickRow: { ...fullPackRow, stale: true },
      pickFiles: [{ index: 0, path: 'ep1.mkv' }],
      rows: [rawCascadePick]
    })
    const staleRes = rankedDeliveryFor({ body: staleBody, answer: null, rows: [], allowAdult: false })
    assert.equal(staleRes.decision, 'refuse', 'Blocker 2: servedDelivery stale guard fires on stale pickRow')
  }

  // Blocker 3: Unmeasured `cascadeItems` (`seeders: 0` + `measurement_missing` / `unmeasured` / `scrape_failed`) NOT treated as dead
  {
    const base = buildFixtureFile()
    for (const status of ['measurement_missing', 'unmeasured', 'scrape_failed']) {
      const rawItem = {
        infoHash: hex('4'),
        title: '[SubsPlease] Unmeasured Show - 01 (1080p).mkv',
        size: 1_200_000_000,
        seeders: 0
      }
      const unmeasuredFile = {
        ...base,
        default: null,
        releases: [makeRow('4', rawItem.title, { size: 1_200_000_000, seeders: null, trusted: true, trustedBy: 'tracker' })],
        downloadRows: [rawItem],
        proofs: { [`${hex('4')}|1`]: { verification: { verdict: 'verified' }, files: [{ index: 0, path: rawItem.title }] } },
        facts: { [hex('4')]: { trusted: true, swarm: { status, ownTrackerZero: false, asked: false } } },
        existence: { [hex('4')]: 'present' }
      }
      const dl = chosenDownload(unmeasuredFile, viewerOf({ anilistId: 990001, seasonal: DEFAULT_SEASONAL, app: appDefaults }), chooseListFileDownload)
      assert.equal(dl.pick.btih, hex('4'), `Blocker 3: swarm.status=${status} with raw seeders=0 is NOT dead`)
    }

    // Confirmed measured_zero / ownTrackerZero IS dead
    const deadSwarmFile = {
      ...base,
      default: null,
      releases: [makeRow('4', '[SubsPlease] Dead Show - 01 (1080p).mkv', { size: 1_200_000_000, seeders: 0, trusted: true, trustedBy: 'tracker' })],
      downloadRows: [{ infoHash: hex('4'), title: '[SubsPlease] Dead Show - 01 (1080p).mkv', size: 1_200_000_000, seeders: 0 }],
      proofs: { [`${hex('4')}|1`]: { verification: { verdict: 'verified' }, files: [{ index: 0, path: 'ep1.mkv' }] } },
      facts: { [hex('4')]: { seeders: 0, trusted: true, swarm: { status: 'measured_zero', ownTrackerZero: true, asked: true } } },
      existence: { [hex('4')]: 'present' },
      answer: { reason: 'no_seeders', privatelyAvailable: [] }
    }
    const dlDead = chosenDownload(deadSwarmFile, viewerOf({ anilistId: 990001, seasonal: DEFAULT_SEASONAL, app: appDefaults }), chooseListFileDownload)
    assert.equal(dlDead.pick.btih, null)
    assert.equal(dlDead.pick.reason, 'no_seeders', 'Blocker 3: measured_zero IS treated as dead')

    // Fallback when fact.swarm is absent: raw seeders === 0 IS dead
    const noSwarmFile = {
      ...deadSwarmFile,
      facts: { [hex('4')]: { trusted: true } }
    }
    const dlNoSwarm = chosenDownload(noSwarmFile, viewerOf({ anilistId: 990001, seasonal: DEFAULT_SEASONAL, app: appDefaults }), chooseListFileDownload)
    assert.equal(dlNoSwarm.pick.btih, null)
    assert.equal(dlNoSwarm.pick.reason, 'no_seeders', 'Blocker 3: absent fact.swarm falls back to seeders === 0')
  }

  // Blocker 4: `effectiveTrust` values & precedence ('seadex' > 'tracker' > 'group', guarded fallback)
  {
    const base = buildFixtureFile()
    const rSeadexAndNyaa = makeRow('1', '[SeaNyaa] Trust Test - 01 (1080p).mkv', { seeders: 40, seadex: true, seadexBest: true, trusted: true, trustedBy: 'tracker' })
    const rTracker = makeRow('2', '[SubsPlease] Trust Test - 01 (1080p).mkv', { seeders: 40, trusted: true, trustedBy: 'tracker' })
    const rLegacyNyaa = makeRow('3', '[Erai-raws] Trust Test - 01 (1080p).mkv', { seeders: 40, trusted: true, trustedBy: 'nyaa' })
    const rUserGroup = makeRow('4', '[MyFanGrp] Trust Test - 01 (1080p).mkv', { seeders: 40, trusted: false, trustedBy: null })
    const rStaleGroup = makeRow('5', '[OtherUserGrp] Trust Test - 01 (1080p).mkv', { seeders: 40, trusted: true, trustedBy: 'group' })
    const trustFile = {
      ...base,
      default: null,
      releases: [rSeadexAndNyaa, rTracker, rLegacyNyaa, rUserGroup, rStaleGroup],
      facts: {
        [hex('1')]: { seeders: 40, trusted: true },
        [hex('2')]: { seeders: 40, trusted: true },
        [hex('3')]: { seeders: 40, trusted: true },
        [hex('4')]: { seeders: 40, trusted: false },
        [hex('5')]: { seeders: 40, trusted: false }
      }
    }
    const v = viewerOf({ anilistId: 990001, seasonal: { ...DEFAULT_SEASONAL, trustedGroups: ['MyFanGrp'] }, app: appDefaults })
    const list = orderedList(trustFile, v, orderListFile)
    const byHash = (c) => list.sections.recommended.find((r) => r.hash === hex(c))
    assert.equal(byHash('1').trustedBy, 'seadex', 'Blocker 4: seadex takes precedence over tracker even when fact.trusted=true')
    assert.equal(byHash('2').trustedBy, 'tracker', 'Blocker 4: tracker trusted emits tracker')
    assert.equal(byHash('3').trustedBy, 'tracker', 'Blocker 4: legacy nyaa input normalizes to tracker')
    assert.equal(byHash('4').trusted, true)
    assert.equal(byHash('4').trustedBy, 'group', 'Blocker 4: trustedGroups emits group (not user)')
    assert.equal(byHash('5').trusted, false, 'Blocker 4: final fallback refuses trustedBy=group not in viewer trustedGroups')
    assert.equal(byHash('5').trustedBy, null)
  }

  // Blocker 5: `rowResolutionRung` R118 curated-best parity (576p/720p seadexBest vs plain 1080p) & upscale at Any vs 1080
  {
    const base = buildFixtureFile()
    // Non-upscale show at 1080p: 576p DVD seadexBest vs plain 1080p WEB-DL
    const r576Best = makeRow('1', '[GintamaDVD] Classic Show - 01 [DVD 576p].mkv', { seeders: 25, seadex: true, seadexBest: true, trusted: true, trustedBy: 'seadex' })
    const r720Best = makeRow('2', '[Curated720] Classic Show - 01 [BD 720p].mkv', { seeders: 30, seadex: true, seadexBest: true, trusted: true, trustedBy: 'seadex' })
    const r1080A = makeRow('3', '[SubsPlease] Classic Show - 01 (1080p).mkv', { seeders: 80, trusted: true, trustedBy: 'tracker' })
    const r1080B = makeRow('4', '[Erai-raws] Classic Show - 01 (1080p).mkv', { seeders: 70, trusted: true, trustedBy: 'tracker' })
    const r1080C = makeRow('5', '[ASW] Classic Show - 01 (1080p).mkv', { seeders: 60, trusted: true, trustedBy: 'tracker' })
    const r118File = {
      ...base,
      default: null,
      releases: [r576Best, r1080A, r1080B, r1080C]
    }
    const v1080 = viewerOf({ anilistId: 990001, seasonal: { ...DEFAULT_SEASONAL, resolution: '1080' }, app: appDefaults })
    const l576 = orderedList(r118File, v1080, orderListFile)
    assert.equal(l576.sections.recommended[0].hash, hex('1'), 'Blocker 5 (R118): 576p seadexBest outranks plain 1080p at wanted=1080')
    assert.equal(l576.resolution.relaxed, false, 'Blocker 5 (R118): 576p seadexBest counted with 1080p rows')

    const l720Curated = orderedList({ ...base, default: null, releases: [r720Best, r1080A, r1080B, r1080C] }, v1080, orderListFile)
    assert.equal(l720Curated.sections.recommended[0].hash, hex('2'), 'Blocker 5 (R118): 720p seadexBest outranks plain 1080p at wanted=1080')

    // Upscale show: at 1080p, curated best 1080p BD beats non-curated 480p DVD (both rung 2, curated wins);
    // at Any (''), native 480p DVD does NOT get rung 2 promotion over a higher-scoring 1080p WEB-DL
    const rUpCurated = makeRow('6', '[CuratedBD] OldShow - 01 [BD 1080p FLAC].mkv', { seeders: 30, seadex: true, seadexBest: true, trusted: true, trustedBy: 'seadex', hdSource: 'upscale' })
    const rUpDvd = makeRow('7', '[RandomDVD] OldShow - 01 [DVD 480p].mkv', { seeders: 30, trusted: false, trustedBy: null, hdSource: 'upscale' })
    const rUpWeb = makeRow('8', '[SubsPlease] OldShow - 01 [1080p WEB-DL HEVC 10bit FLAC].mkv', { seeders: 120, trusted: true, trustedBy: 'tracker', hdSource: 'upscale' })
    const upFile1080 = { ...base, default: null, releases: [rUpCurated, rUpDvd, rUpWeb] }
    const lUp1080 = orderedList(upFile1080, v1080, orderListFile)
    assert.equal(lUp1080.sections.recommended[0].hash, hex('6'), 'Blocker 5: curated best takes rung 2 on upscale show ahead of non-curated DVD')

    const upNoCurated = { ...base, default: null, releases: [rUpDvd, rUpWeb] }
    const vAny = viewerOf({ anilistId: 990001, seasonal: { ...DEFAULT_SEASONAL, resolution: '' }, app: appDefaults })
    const lUpAny = orderedList(upNoCurated, vAny, orderListFile)
    assert.equal(lUpAny.sections.recommended[0].hash, hex('8'), 'Blocker 5: at Any resolution, upscale rung 2 promotion is inert so higher-scoring 1080p leads')
  }

  // Blocker 6: `rowPatchFor` preserves `possible: { badge, why, cls }` on `possible` & `stale` rows outside `file.default`
  {
    const base = buildFixtureFile()
    const rPossible = makeRow('6', '[MaybeGrp] Kessoku Fixture - 01 (1080p).mkv', {
      seeders: 15,
      wideSection: 'possible',
      possibleReason: 'episode_mismatch'
    })
    rPossible.possible = { badge: 'Possibly inaccurate', why: 'File number may belong to another season', cls: 'chip-warn' }
    const rStale = makeRow('8', '[OldGrp] Kessoku Fixture - 01 (1080p).mkv', {
      seeders: 10,
      wideSection: 'possible',
      possibleReason: 'stale'
    })
    rStale.stale = true
    rStale.possible = { badge: 'Stale', why: 'Not seen in the latest index check', cls: 'chip-bad' }

    const posFile = { ...base, default: null, releases: [...base.releases, rPossible, rStale] }
    const vNonDefault = viewerOf({ anilistId: 990001, seasonal: DEFAULT_SEASONAL, app: appDefaults, lastUsed: { group: 'Erai-raws' } })
    const list = orderedList(posFile, vNonDefault, orderListFile)
    assert.equal(list.sections.possible.length, 2)
    assert.equal(list.sections.possible[0].hash, hex('8'), 'stale row ordered first in possible')
    assert.deepEqual(list.sections.possible[0].labels[0], {
      text: 'Stale',
      cls: 'chip-bad',
      title: 'Not seen in the latest index check'
    }, 'Blocker 6: stale reason badge preserved in rowPatchFor')
    assert.deepEqual(list.sections.possible[1].labels[0], {
      text: 'Possibly inaccurate',
      cls: 'chip-warn',
      title: 'File number may belong to another season'
    }, 'Blocker 6: possible reason badge preserved in rowPatchFor')
  }

  // Polish 7: `isFansubRow` recognizes `fansub: true` and `groupCategory: 'fansub'`
  {
    const base = buildFixtureFile()
    const rFanFlag = makeRow('1', '[FlagSub] Fan Test - 01 (1080p).mkv', { seeders: 40, trusted: true, trustedBy: 'tracker' })
    rFanFlag.fansub = true
    const rFanCat = makeRow('2', '[CatSub] Fan Test - 01 (1080p).mkv', { seeders: 40, trusted: true, trustedBy: 'tracker' })
    rFanCat.groupCategory = 'fansub'
    const fanFile = { ...base, default: null, releases: [rFanFlag, rFanCat] }
    const list = orderedList(fanFile, viewerOf({ anilistId: 990001, seasonal: DEFAULT_SEASONAL, app: appDefaults }), orderListFile)
    assert.equal(list.sections.recommended[0].ladderSection, 'fansub', 'Polish 7: fansub:true placed in fansub ladder section')
    assert.equal(list.sections.recommended[1].ladderSection, 'fansub', 'Polish 7: groupCategory:fansub placed in fansub ladder section')
  }

  // Polish 8: `client.forget({ anilistId, episode })` evicts cached `.list.json`
  {
    const file = buildFixtureFile()
    let hits = 0
    const fetch = async () => {
      hits++
      return new Response(JSON.stringify(file), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const client = createReleaseIndexClient({ base: 'https://index.test', fetch })
    assert.ok(await client.listFile({ anilistId: 990001, episode: 1 }))
    assert.equal(hits, 1)
    assert.ok(await client.listFile({ anilistId: 990001, episode: 1 }))
    assert.equal(hits, 1, 'cached hit before forget')
    client.forget({ anilistId: 990001, episode: 1 })
    assert.ok(await client.listFile({ anilistId: 990001, episode: 1 }))
    assert.equal(hits, 2, 'Polish 8: forget({ anilistId, episode }) evicted cached .list.json')
  }

  // Polish 9: `chooseListFileDownload` returns `null` when `file.proofs === null` (clean fallback to POST /rank)
  {
    const uncheckedFile = { ...buildFixtureFile(), proofs: null }
    const v = viewerOf({ anilistId: 990001, seasonal: DEFAULT_SEASONAL, app: appDefaults })
    assert.equal(chooseListFileDownload(uncheckedFile, v), null, 'Polish 9: file.proofs === null returns null for POST /rank fallback')
    assert.equal(chosenDownload(uncheckedFile, v, chooseListFileDownload), null)
  }

  // Polish 10: Usenet deleted existence (`file.existence[hashOf(p)] === 'deleted'`) skips deleted NZB post
  {
    const delUsenetFile = buildFixtureFile()
    delUsenetFile.existence[hex('a')] = 'deleted'
    const vUsenetPref = viewerOf({
      anilistId: 990001,
      seasonal: { ...DEFAULT_SEASONAL, usenet: { enabled: true, preferDelivery: 'usenet' } },
      app: appDefaults
    })
    const dl = chosenDownload(delUsenetFile, vUsenetPref, chooseListFileDownload)
    assert.notEqual(dl.pick.kind, 'nzb', 'Polish 10: deleted Usenet post skipped even under preferDelivery=usenet')
    assert.notEqual(dl.pick.btih, hex('a'), 'deleted torrent hash skipped too')
  }

  // Polish 11: Size-band tie-breaking (`sortEngine.js:962-1036`: standard > mini > tiny > unknown > huge, smallest-overshoot when all oversized)
  {
    const base = buildFixtureFile()
    const mk = (c, grp, size) => makeRow(c, `[${grp}] SizeBand - 01 (1080p).mkv`, { size, seeders: 50, trusted: true, trustedBy: 'tracker' })
    const rStd = mk('1', 'GrpStd', 1_200_000_000)
    const rMini = mk('2', 'GrpMini', 400_000_000)
    const rTiny = mk('3', 'GrpTiny', 200_000_000)
    const rUnk = mk('4', 'GrpUnk', 0)
    const rHugeSmall = mk('5', 'GrpHugeS', 2_100_000_000)
    const rHugeBig = mk('6', 'GrpHugeB', 4_800_000_000)
    const all = [rStd, rMini, rTiny, rUnk, rHugeSmall, rHugeBig]
    const sizeFile = {
      ...base,
      default: null,
      releases: all,
      downloadRows: all,
      proofs: Object.fromEntries(all.map((r) => [`${r.hash}|1`, { verification: { verdict: 'verified' }, files: [{ index: 0, path: r.title }] }])),
      facts: Object.fromEntries(all.map((r) => [r.hash, { seeders: 50, trusted: true, swarm: { status: 'measured_live', ownTrackerZero: false, asked: true } }])),
      existence: Object.fromEntries(all.map((r) => [r.hash, 'present']))
    }
    const pickWithExcl = (excludeHashes) => chosenDownload(
      sizeFile,
      viewerOf({ anilistId: 990001, seasonal: { ...DEFAULT_SEASONAL, autoGrabSize: 'standard' }, app: appDefaults, excludeHashes }),
      chooseListFileDownload
    ).pick.btih

    assert.equal(pickWithExcl([]), hex('1'), 'Polish 11: standard beats mini/tiny/unknown/huge')
    assert.equal(pickWithExcl([hex('1')]), hex('2'), 'Polish 11: mini beats tiny/unknown/huge')
    assert.equal(pickWithExcl([hex('1'), hex('2')]), hex('3'), 'Polish 11: tiny beats unknown/huge')
    assert.equal(pickWithExcl([hex('1'), hex('2'), hex('3')]), hex('4'), 'Polish 11: unknown sits behind measured in-band and ahead of overflow')
    assert.equal(pickWithExcl([hex('1'), hex('2'), hex('3'), hex('4')]), hex('5'), 'Polish 11: smallest-overshoot (2.1 GB) beats larger overshoot (4.8 GB) when all oversized')
  }
}

console.log('list-file-ordering selftest: ok')
