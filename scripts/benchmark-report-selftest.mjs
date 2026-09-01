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

/** One fully proven picker row, used to make the report's delivery-proof gate executable. */
function reportFileProof (tamper) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-benchmark-file-proof-'))
  try {
    const library = { exportedAt: null, entries: [{ id: 1, malRank: 1 }] }
    const libraryPath = path.join(dir, 'library-selftest.json')
    fs.writeFileSync(libraryPath, JSON.stringify(library, null, 2))
    const target = {
      builderVersion: 'audit-target-v2',
      anilistId: 1,
      rawSearchTitles: ['Example Saga Season 2'],
      titles: ['Example Saga Season 2'],
      format: 'TV',
      episodes: 12,
      nextEpisode: 1,
      latestAired: 12,
      seasonHint: 2,
      relatedTitles: []
    }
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
      isPack: false,
      seadex: false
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
        pick: null,
        selectedFileManifestAvailable: true,
        verification: verifyBenchmarkCandidate(selected, target),
        selectedFileVerification: fileRecord
      },
      status: 'ok'
    }
    if (tamper) tamper({ row, dir })
    fs.writeFileSync(path.join(dir, 'probe-1.json'), JSON.stringify(row, null, 2))
    const outPath = path.join(dir, 'report.json')
    execFileSync(process.execPath, [reportPath, '--dir', dir, '--out', outPath], { stdio: 'ignore' })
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

check('an incompatible benchmark scope remains rejected',
  reportFileProof(({ row }) => {
    row.benchmarkScope = 'whole-series'
  }).integrity.scopeMismatchIds.includes(1))

check('a fully hash-pinned selected file can satisfy strict delivery certification',
  reportFileProof().strictReady === true)

check('a missing selected-file proof is an integrity failure',
  reportFileProof(({ row }) => { row.productionSelection.selectedFileVerification = null })
    .integrity.missingSelectedFileVerificationIds.includes(1))

check('an edited torrent manifest cannot retain its old proof hash',
  reportFileProof(({ row }) => { row.productionSelection.selectedFileVerification.manifest.files[0].path = 'Video/Example Saga S03 - 01.mkv' })
    .integrity.selectedFileManifestHashMismatchIds.includes(1))

check('a hand-edited delivery selection is replayed and refused',
  reportFileProof(({ row }) => { row.productionSelection.selectedFileVerification.deliverySelectedFileIndexes = [] })
    .integrity.selectedFileDeliveryPlanMismatchIds.includes(1))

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
