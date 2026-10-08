#!/usr/bin/env node
// Read-only inventory of retained, independently verified OVA/ONA/SPECIAL selections.
// Usage: node scripts/audit-verified-extra-selections.mjs [ledger.json]
import fs from 'node:fs';
import crypto from 'node:crypto';
import pathModule from 'node:path';
import assert from 'node:assert/strict';
import { verifyBenchmarkTorrentManifest } from '../common/modules/seasonal/grab/benchmarkVerifier.js';

const ledgerPath = process.argv[2] || '.local/tv-remediation-2026-09-09/full-mal-ledger-after-runtime22-v1.json';
const ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
const evidenceRoot = pathModule.dirname(ledgerPath);
const reportsByHash = new Map();
for (const name of fs.readdirSync(evidenceRoot).filter(name => name.endsWith('-certification-report.json'))) {
  const reportPath = pathModule.join(evidenceRoot, name);
  const bytes = fs.readFileSync(reportPath);
  reportsByHash.set(crypto.createHash('sha256').update(bytes).digest('hex'), {
    report: JSON.parse(bytes), directory: pathModule.join(evidenceRoot, name.replace(/-report\.json$/, '-v1')),
  });
}
const rows = ledger.rows.filter(row => row.status === 'verified_retained_evidence' && ['ONA', 'OVA', 'SPECIAL'].includes(row.format));
const findings = [];
const errors = [];
for (const row of rows) {
  const targeted = row.independent?.evidenceScope === 'sealed_targeted_episode_one';
  const latestReport = targeted ? reportsByHash.get(row.independent.reportSha256) : null;
  const path = targeted
    ? pathModule.join(latestReport?.directory || '', `probe-${row.anilistId}.json`)
    : row.baseline?.probePath;
  if (!path || !fs.existsSync(path)) { errors.push({ malId: row.malId, reason: 'probe_missing' }); continue; }
  const bytes = fs.readFileSync(path);
  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  if (!targeted && sha !== row.baseline.probeSha256) { errors.push({ malId: row.malId, reason: 'probe_hash_mismatch', actualSha256: sha }); continue; }
  const probe = JSON.parse(bytes);
  if (targeted && (latestReport.report.rows.find(item => item.id === row.anilistId)?.independentVerdict !== 'verified'
    || probe.runManifestFingerprint !== latestReport.report.run.manifestFingerprint)) {
    errors.push({ malId: row.malId, reason: 'targeted_probe_report_mismatch' }); continue;
  }
  const selection = probe.productionSelection;
  const proof = selection?.selectedFileVerification;
  const verification = proof?.verification;
  const selectedFiles = verification?.selectedFiles || [];
  if (verification?.verdict !== 'verified' || !selectedFiles.length) {
    errors.push({ malId: row.malId, reason: 'baseline_probe_not_verified', verdict: verification?.verdict });
    continue;
  }
  let catalogRaw = null;
  try { catalogRaw = JSON.parse(proof.catalogReference?.json || 'null'); } catch {}
  const selectedBasename = selectedFiles[0]?.path?.split('/').at(-1);
  const catalogSelectedFile = catalogRaw?.files?.find(file => file.filename === selectedBasename);
  const durationLine = catalogSelectedFile?.info?.mediainfo?.match(/^Duration\s*:\s*([^\r\n]+)/m)?.[1] || null;
  const candidate = selection.selected?.strictCandidateInput || selection.selected;
  const current = verifyBenchmarkTorrentManifest(candidate, probe.targetSnapshot, proof.manifest, {
    selectedFileIndexes: proof.deliverySelectedFileIndexes || verification.selectedFileIndexes,
    wholePackFallback: proof.deliveryWholePackFallback,
    usedFileIndexHint: proof.deliveryUsedFileIndexHint,
    fileIndexHintStatus: proof.deliveryFileIndexHintStatus,
    catalogReference: proof.catalogReference,
  });
  findings.push({
    malId: row.malId, anilistId: row.anilistId, format: row.format, title: row.title,
    episodes: probe.episodes, targetEpisode: probe.episode, targetYear: probe.targetSnapshot?.year,
    targetDurationMinutes: probe.targetSnapshot?.duration, selectedDurationLine: durationLine,
    targetAnidbAid: probe.targetSnapshot?.anidbAid,
    relatedSeries: (probe.targetSnapshot?.relatedTitles || []).filter(relation =>
      ['TV', 'TV_SHORT'].includes(relation.format) &&
      ['ALTERNATIVE', 'PARENT', 'SEQUEL', 'PREQUEL'].includes(relation.relationType))
      .map(relation => ({ id: relation.id, relationType: relation.relationType,
        format: relation.format, episodes: relation.episodes, year: relation.year, title: relation.titles?.[0] })),
    selectedTitle: selection.selected?.title, hash: selection.selected?.infoHash,
    selectedPublishedAt: selection.selected?.date,
    catalogAid: verification.catalogReference?.anidbAid,
    manifestVideoCount: proof.manifest?.files?.filter(file => /\.(mkv|mp4|avi|wmv|m4v)$/i.test(file.path)).length,
    selectedPaths: selectedFiles.map(file => file.path),
    selectedIndexes: selectedFiles.map(file => file.index),
    selectedPathVerdicts: selectedFiles.map(file => file.verification?.basenameVerification?.verdict),
    runtimeMappingVerified: row.independent?.runtimeMappingVerified,
    oldFileVerdict: verification.verdict, currentFileVerdict: current.verdict,
    currentConflicts: current.conflicts, currentUncertainties: current.uncertainties,
    probePath: path, probeSha256: sha, evidenceScope: row.independent?.evidenceScope,
  });
}
const result = { ledgerPath, totalVerified: ledger.summary.statuses.verified_retained_evidence,
  scopedRows: rows.length, assessed: findings.length, errors, findings };
if (process.argv.includes('--assert-sealed-2026-09-25')) {
  assert.equal(result.totalVerified, 3758);
  assert.equal(result.scopedRows, 376);
  assert.equal(result.assessed, 376);
  assert.deepEqual(result.errors, []);
  const disputed = findings.filter(item => item.currentUncertainties.includes('selected_file_related_series_identity_unproven'))
    .map(item => item.malId).sort((a, b) => a - b);
  assert.deepEqual(disputed, [208, 1384, 1762, 2016, 7762, 19469, 37760, 42829]);
  for (const id of [629, 1859, 6171, 37109, 6959]) {
    assert.ok(!disputed.includes(id), `valid mixed-pack/extra ${id} was flagged`);
  }
}
console.log(JSON.stringify(result, null, 2));
