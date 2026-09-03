/**
 * Regression cover for the seasonal benchmark report's evidence checks.
 *
 * The matcher selftest proves the verifier's verdicts. Nothing proved that the report still
 * replays stored target/query/torrent evidence after matcher changes instead of discarding a
 * whole long-running corpus. This builds throwaway corpora under the OS temp directory and
 * asserts the reporter's answer; it never writes inside the repository.
 *
 * Usage: node scripts/benchmark-report-selftest.mjs
 */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  BENCHMARK_FILE_VERIFIER_VERSION,
  BENCHMARK_TORRENT_EVIDENCE_VERSION,
  BENCHMARK_VERIFIER_VERSION,
  verifyBenchmarkAccepts,
  verifyBenchmarkCandidate,
  verifyBenchmarkTorrentManifest
} from '../common/modules/seasonal/grab/benchmarkVerifier.js'
import { seasonalManifestDeliverySelection } from '../common/modules/seasonal/grab/deliveryPlan.js'
import {
  collectTitleSources,
  expandTitleVariants,
  localeTitleKeys,
  nativeTitlesFor,
  titlesFromAniMappings
} from '../common/modules/seasonal/grab/titleNormalize.js'
import { shouldSearchUntagged } from '../common/modules/seasonal/grab/showAliases.js'
import {
  absoluteFromMappings,
  allowedSearchEpisodes,
  mappedEpisodeFromMappings,
  priorPartOffset,
  resolveAbsoluteEpisodeForTarget,
  resolveSeasonHint,
  resolveTvSlotEpisodeForTarget
} from '../common/modules/seasonal/grab/episodeMapping.js'
import { toTorrentFile } from 'parse-torrent'

const here = path.dirname(fileURLToPath(import.meta.url))
const reportPath = path.join(here, 'seasonal-benchmark-report.mjs')

let passed = 0
const failures = []

function check (name, condition) {
  if (condition) passed++
  else failures.push(name)
  console.log(`  ${condition ? '✓' : '✗'} ${name}`)
}

function sha256 (value) {
  return createHash('sha256').update(value).digest('hex')
}

/** A source-shaped target/evidence pair, deliberately independent from a live API. */
function fixtureTargetSnapshot () {
  const media = {
    id: 1,
    title: {
      romaji: 'Example Saga Season 2',
      english: 'Example Saga Season 2',
      native: null,
      userPreferred: 'Example Saga Season 2'
    },
    synonyms: [],
    format: 'TV',
    episodes: 12,
    mediaStatus: 'FINISHED',
    progress: 0,
    relations: { edges: [] }
  }
  const mappings = {
    mappings: {},
    titles: {},
    episodes: { '1': { seasonNumber: 2, episodeNumber: 1 } }
  }
  const episode = 1
  const seasonHint = resolveSeasonHint(media, mappings, episode)
  const mappingTitles = titlesFromAniMappings(mappings)
  const { searchPriority, matchTitles } = collectTitleSources(media, {}, {
    mappingTitles,
    localeTitleKeys: localeTitleKeys(mappings)
  })
  const expanded = expandTitleVariants(matchTitles, {
    forSearch: searchPriority,
    seasonHint: shouldSearchUntagged(media.id) ? undefined : (seasonHint || undefined)
  })
  const mediaTitles = [media.title.romaji, media.title.english, media.title.userPreferred].filter(Boolean)
  const { priorPartEpisodes, priorChainComplete } = priorPartOffset(media, {
    resolveMedia: () => null,
    titles: mediaTitles
  })
  const absoluteEpisode = resolveAbsoluteEpisodeForTarget({
    mappings,
    episode,
    titles: mediaTitles,
    format: media.format,
    episodes: media.episodes,
    priorPartEpisodes,
    priorChainComplete,
    seasonHint
  })
  const evidence = {
    version: 'benchmark-target-evidence-v2',
    requestedEpisode: episode,
    media,
    aniZipMapping: mappings,
    extrasParentMedia: null,
    parentAniZipMapping: null,
    prequelGraph: { resolverAvailable: true, truncated: false, media: [], unresolvedIds: [] },
    year: { source: 'none', value: null }
  }
  const target = {
    builderVersion: 'audit-target-v4',
    anilistId: 1,
    rawSearchTitles: ['Example Saga Season 2'],
    titles: expanded.titles,
    mappingTitles,
    searchPriority,
    searchQueries: expanded.searchQueries,
    format: 'TV',
    episodes: 12,
    nextEpisode: episode,
    latestAired: 12,
    progress: 0,
    mappedEpisode: mappedEpisodeFromMappings(mappings, episode),
    absoluteEpisode,
    absoluteEpisodePrior: null,
    tvSlotEpisode: resolveTvSlotEpisodeForTarget({ titles: mediaTitles, format: media.format, episodes: media.episodes }),
    episodeNumbering: null,
    episodeOffset: null,
    partHint: null,
    seasonHint,
    extrasParentSeasonHint: null,
    anidbAid: null,
    anidbEid: null,
    year: null,
    airing: false,
    resolution: '1080',
    nativeTitles: nativeTitlesFor(media, mappings),
    relatedTitles: [],
    mappingSha256: sha256(JSON.stringify(mappings)),
    parentMappingSha256: null,
    relationSnapshotSha256: sha256(JSON.stringify([])),
    targetEvidence: evidence,
    targetEvidenceSha256: sha256(JSON.stringify(evidence))
  }
  target.allowedEpisodes = allowedSearchEpisodes(target)
  return target
}

function rehashTargetEvidence (target) {
  target.targetEvidenceSha256 = sha256(JSON.stringify(target.targetEvidence))
}

function frozenShortTitleYearOverride (value = 2001) {
  return {
    source: 'short_title_override',
    value,
    shortTitleYearOverride: {
      anilistId: 1,
      value,
      tablePath: '.local/downloads/cyndninja-coverage/short-title-years.json',
      tableSha256: 'a'.repeat(64)
    }
  }
}

/** One fully proven picker row, used to make the report's delivery-proof gate executable. */
function reportFileProof (tamper, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-benchmark-file-proof-'))
  try {
    const target = fixtureTargetSnapshot()
    const library = { exportedAt: null, entries: [{ ...target.targetEvidence.media, malRank: 1 }] }
    const libraryPath = path.join(dir, 'library-selftest.json')
    fs.writeFileSync(libraryPath, JSON.stringify(library, null, 2))
    const torrentName = '[Group] Example Saga Season 2 [1080p]'
    const rawTorrent = toTorrentFile({
      info: {
        name: Buffer.from(torrentName),
        'piece length': 16_384,
        pieces: Buffer.alloc(20),
        files: [{
          length: 700_000_000,
          path: [Buffer.from('Video'), Buffer.from('Example Saga S02 - 01.mkv')]
        }]
      }
    })
    // Derived once from the fixture's immutable `info` dictionary. The report subsequently
    // parses rawTorrent itself, so a drift here turns the ready fixture red immediately.
    const infoHash = '28ac3b9c3a941fb1a34e124419682568ecbcfa5a'
    const selected = {
      title: '[Group] Example Saga S02E01 [1080p]',
      infoHash,
      link: 'https://example.test/download/1.torrent',
      host: 'nyaa',
      group: 'Group',
      isPack: false,
      seadex: false,
      seeders: 10,
      kind: 'torrent',
      matchedEpisode: 1
    }
    const torrentManifest = {
      infoHash,
      name: torrentName,
      files: [{ path: `${torrentName}/Video/Example Saga S02 - 01.mkv`, length: 700_000_000 }]
    }
    const delivery = seasonalManifestDeliverySelection(target, selected.title, torrentManifest)
    const torrentSha256 = sha256(rawTorrent)
    const torrentEvidencePath = `selected-torrent-metadata/${infoHash}-${torrentSha256}.torrent`
    const evidencePath = path.join(dir, ...torrentEvidencePath.split('/'))
    fs.mkdirSync(path.dirname(evidencePath), { recursive: true })
    fs.writeFileSync(evidencePath, rawTorrent)
    const fileRecord = {
      version: BENCHMARK_FILE_VERIFIER_VERSION,
      source: 'http_torrent',
      url: selected.link,
      fetchStatus: 'fetched',
      fetchReason: null,
      manifest: torrentManifest,
      manifestSha256: sha256(JSON.stringify(torrentManifest)),
      torrentEvidenceVersion: BENCHMARK_TORRENT_EVIDENCE_VERSION,
      torrentEvidencePath,
      torrentSha256,
      torrentBytes: rawTorrent.byteLength,
      deliveryPlan: delivery.deliveryPlan,
      deliverySelectedFileIndexes: delivery.selectedFileIndexes,
      deliveryWholePackFallback: delivery.wholePackFallback,
      deliveryUsedFileIndexHint: !!delivery.usedFileIndexHint,
      deliveryFileIndexHintStatus: delivery.fileIndexHintStatus || null,
      verification: verifyBenchmarkTorrentManifest(selected, target, torrentManifest, delivery)
    }
    const ledger = [selected]
    const row = {
      id: 1,
      benchmarkScope: 'episode_one_modal_discovery_relaxed',
      episode: 1,
      targetSnapshot: target,
      queriesBudget: [],
      queryPayloadSha256: sha256(JSON.stringify([])),
      nonSeadexCount: 1,
      acceptedLedger: ledger,
      verification: verifyBenchmarkAccepts(ledger, target),
      productionSelection: {
        picker: 'pickAcceptableRelease',
        policy: 'DEFAULT_SETTINGS',
        ok: true,
        reason: null,
        selected,
        pick: {
          winner: {
            releaseGroup: 'Group',
            preferredSlot: null,
            resolution: 'any',
            parsedEpisode: 1,
            matchedEpisode: 1,
            title: selected.title,
            hash: infoHash,
            kind: 'torrent'
          },
          ranked: [{
            title: selected.title,
            group: 'Group',
            seeders: 10,
            trusted: false,
            seadex: false,
            kind: 'torrent',
            qualityScore: 0,
            totalScore: 0,
            ladderSection: null
          }]
        },
        selectedFileManifestAvailable: true,
        verification: verifyBenchmarkCandidate(selected, target),
        selectedFileVerification: fileRecord
      },
      status: 'ok'
    }
    if (tamper) tamper({ row, dir })
    fs.writeFileSync(path.join(dir, 'probe-1.json'), JSON.stringify(row, null, 2))
    const outPath = path.join(dir, 'report.json')
    const reportArgs = [reportPath, '--dir', dir, '--out', outPath]
    if (opts.requireCurrentSource) reportArgs.push('--require-current-source')
    execFileSync(process.execPath, reportArgs, { stdio: 'ignore' })
    return JSON.parse(fs.readFileSync(outPath, 'utf8'))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

console.log('benchmark report evidence checks')

check('a legacy manifest cannot invalidate independently replayable evidence',
  reportFileProof(({ dir }) => {
    fs.writeFileSync(path.join(dir, 'benchmark-manifest.json'), JSON.stringify({
      fingerprint: 'obsolete-source-revision',
      sources: { productionSourceTreeSha256: 'old-code' }
    }))
  }).strictReady === true)

check('older verifier labels are replayed instead of invalidating the whole corpus',
  reportFileProof(({ row }) => {
    row.runManifestFingerprint = 'obsolete-source-revision'
    row.verification.version = 'strict-title-v1'
    row.productionSelection.selectedFileVerification.version = 'strict-file-v0'
    row.productionSelection.selectedFileVerification.torrentEvidenceVersion = 'torrent-evidence-v0'
    row.productionSelection.selectedFileVerification.verification.version = 'strict-file-v0'
  }).strictReady === true)

check('current-runtime certification refuses a corpus without its frozen source manifest',
  reportFileProof(null, { requireCurrentSource: true })
    .integrity.currentSourceProvenanceIssues.includes('missing_run_manifest'))

check('an incompatible benchmark scope remains rejected',
  reportFileProof(({ row }) => {
    row.benchmarkScope = 'whole-series'
  }).integrity.scopeMismatchIds.includes(1))

check('a fully hash-pinned selected file can satisfy strict delivery certification',
  reportFileProof().strictReady === true)

check('a legacy target snapshot without frozen source facts cannot certify',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence = null
    row.targetSnapshot.targetEvidenceSha256 = null
  }).integrity.missingTargetEvidenceIds.includes(1))

check('a short-title year override carries its exact frozen source record',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence.year = frozenShortTitleYearOverride()
    row.targetSnapshot.year = 2001
    rehashTargetEvidence(row.targetSnapshot)
  }).strictReady === true)

check('a bare short-title override cannot certify without its frozen source record',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence.year = { source: 'short_title_override', value: 2001 }
    row.targetSnapshot.year = 2001
    rehashTargetEvidence(row.targetSnapshot)
  }).integrity.targetIdentityEvidenceMismatchIds.includes(1))

check('a short-title override for another AniList id cannot certify',
  reportFileProof(({ row }) => {
    const override = frozenShortTitleYearOverride()
    override.shortTitleYearOverride.anilistId = 2
    row.targetSnapshot.targetEvidence.year = override
    row.targetSnapshot.year = 2001
    rehashTargetEvidence(row.targetSnapshot)
  }).integrity.targetIdentityEvidenceMismatchIds.includes(1))

check('a changed raw mapping season is replayed instead of trusting the stored season hint',
  reportFileProof(({ row }) => {
   row.targetSnapshot.targetEvidence.aniZipMapping.episodes['1'].seasonNumber = 1
    // Remove the title's explicit declaration too: this makes the frozen mapping the source
    // of the season hint, exactly the case that used to be invisible behind mappingSha256.
    row.targetSnapshot.targetEvidence.media.title.romaji = 'Example Saga'
    row.targetSnapshot.targetEvidence.media.title.english = 'Example Saga'
    row.targetSnapshot.targetEvidence.media.title.userPreferred = 'Example Saga'
    rehashTargetEvidence(row.targetSnapshot)
  }).integrity.targetEpisodeEvidenceMismatchIds.includes(1))

check('a target-evidence edit without its frozen digest is refused',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence.aniZipMapping.episodes['1'].seasonNumber = 1
  }).integrity.targetEvidenceDigestMismatchIds.includes(1))

check('a changed frozen source title cannot retain the old verifier identity',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence.media.title.romaji = 'Different Franchise Season 2'
    rehashTargetEvidence(row.targetSnapshot)
  }).integrity.targetIdentityEvidenceMismatchIds.includes(1))

check('the selected parent relation is replayed rather than accepted as a bare hash',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence.extrasParentMedia = { id: 99, format: 'TV', episodes: 12 }
    rehashTargetEvidence(row.targetSnapshot)
  }).integrity.targetParentEvidenceMismatchIds.includes(1))

check('a prequel edge cannot be omitted from frozen absolute-episode evidence',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence.media.relations = {
      edges: [{ relationType: 'PREQUEL', node: { id: 2, format: 'TV', episodes: 12 } }]
    }
    rehashTargetEvidence(row.targetSnapshot)
  }).integrity.malformedTargetEvidenceIds.includes(1))

check('an accepted ledger row without a real picker selection cannot certify delivery',
  (() => {
    const report = reportFileProof(({ row }) => { row.productionSelection.ok = false })
    return report.strictReady === false && report.integrity.acceptedWithoutPickerSelectionIds.includes(1)
  })())

check('a missing selected-file proof is an integrity failure',
  reportFileProof(({ row }) => { row.productionSelection.selectedFileVerification = null })
    .integrity.missingSelectedFileVerificationIds.includes(1))

check('an edited torrent manifest cannot retain its old proof hash',
  reportFileProof(({ row }) => { row.productionSelection.selectedFileVerification.manifest.files[0].path = 'Video/Example Saga S03 - 01.mkv' })
    .integrity.selectedFileManifestHashMismatchIds.includes(1))

check('a hand-edited delivery selection is replayed and refused',
  reportFileProof(({ row }) => { row.productionSelection.selectedFileVerification.deliverySelectedFileIndexes = [] })
    .integrity.selectedFileDeliveryPlanMismatchIds.includes(1))

check('a hand-edited provider-hint selection record is replayed and refused',
  reportFileProof(({ row }) => { row.productionSelection.selectedFileVerification.deliveryUsedFileIndexHint = true })
    .integrity.selectedFileDeliveryHintMismatchIds.includes(1))

check('a picker selection that no longer matches its recorded winner is refused',
  reportFileProof(({ row }) => { row.productionSelection.pick.winner.title = 'A different release' })
    .integrity.selectionPickerTraceMismatchIds.includes(1))

check('a missing raw torrent evidence is refused',
  reportFileProof(({ row }) => { row.productionSelection.selectedFileVerification.torrentEvidencePath = null })
    .integrity.missingSelectedTorrentEvidenceIds.includes(1))

check('tampered raw torrent metadata is refused by its byte hash',
  reportFileProof(({ row, dir }) => {
    const record = row.productionSelection.selectedFileVerification
    fs.writeFileSync(path.join(dir, ...record.torrentEvidencePath.split('/')), Buffer.from('not a torrent'))
  }).integrity.selectedTorrentEvidenceHashMismatchIds.includes(1))

check('a different valid torrent manifest cannot be substituted',
  reportFileProof(({ row, dir }) => {
    const record = row.productionSelection.selectedFileVerification
    const alternate = toTorrentFile({
      info: {
        name: Buffer.from('[Group] Example Saga Season 3 [1080p]'),
        'piece length': 16_384,
        pieces: Buffer.alloc(20),
        files: [{
          length: 700_000_000,
          path: [Buffer.from('Video'), Buffer.from('Example Saga S03 - 01.mkv')]
        }]
      }
    })
    fs.writeFileSync(path.join(dir, ...record.torrentEvidencePath.split('/')), alternate)
    record.torrentSha256 = sha256(alternate)
    record.torrentBytes = alternate.byteLength
  }).integrity.selectedTorrentEvidenceManifestMismatchIds.includes(1))

console.log(`\n${passed} assertions passed`)
if (failures.length) {
  console.error(`${failures.length} failed:\n  ${failures.join('\n  ')}`)
  process.exitCode = 1
}
