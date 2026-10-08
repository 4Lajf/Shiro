import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { verifyFrozenSourceSeal, verifyRow } from '../.local/tv-remediation-2026-09-09/certify-retained-runtime-mapping.mjs';
import { renameWithRetry } from './windows-fs-retry.mjs';

const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const bytes = file => fs.readFileSync(file);
const read = file => JSON.parse(bytes(file));
const check = (ok, message) => { if (!ok) throw Error(message); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export async function reconcileDirectMapping (config) {
  const parentBytes = bytes(config.parentLedger);
  const parent = JSON.parse(parentBytes);
  const scopeParentBytes = config.scopeParentLedger ? bytes(config.scopeParentLedger) : parentBytes;
  const scopeParent = config.scopeParentLedger ? JSON.parse(scopeParentBytes) : parent;
  const certificateBytes = bytes(config.certificate);
  const certificate = JSON.parse(certificateBytes);
  const preflightBytes = bytes(certificate.preflightPath);
  const preflight = JSON.parse(preflightBytes);
  const runnerBytes = bytes(certificate.runnerPath);
  check(parent.diagnosticOnly === true && parent.finalResolved === false &&
    parent.rows?.length === 10000 && new Set(parent.rows.map(row => row.malId)).size === 10000,
  'parent_universe_invalid');
  check(certificate.version === 'retained-runtime-mapping-certificate-v1' &&
    certificate.mappingOnly === true && certificate.currentSourceCertified === false &&
    certificate.fullPickerReplayed === false && certificate.diagnosticOnly === true &&
    certificate.requestedMalIds === null &&
    certificate.parentLedgerPath === (config.scopeParentLedger || config.parentLedger) &&
    certificate.parentLedgerSha256 === sha(scopeParentBytes) &&
    certificate.preflightSha256 === sha(preflightBytes) &&
    certificate.runnerSha256 === sha(runnerBytes),
  'certificate_receipt_invalid');
  const refs = Array.isArray(preflight.actionableRows)
    ? preflight.actionableRows.map(row => ({ malId: row.malId, anilistId: row.anilistId, row }))
    : preflight.actionableRowShards;
  check(preflight.parentLedgerSha256 === sha(scopeParentBytes) &&
    preflight.parentLedgerPath === (config.scopeParentLedger || config.parentLedger) &&
    Array.isArray(refs) && refs.length === certificate.rows?.length &&
    certificate.counts?.mapping_verified === certificate.rows.length,
  'preflight_coverage_invalid');
  const byMal = new Map(parent.rows.map(row => [row.malId, row]));
  if (config.scopeParentLedger) {
    check(scopeParent.rows?.length === 10000 &&
      new Set(scopeParent.rows.map(row => row.malId)).size === 10000,
    'scope_parent_universe_invalid');
    const priorByMal = new Map(scopeParent.rows.map(row => [row.malId, row]));
    for (const row of parent.rows) {
      const prior = priorByMal.get(row.malId);
      check(prior && row.rank === prior.rank && row.title === prior.title &&
        row.anilistId === prior.anilistId && row.malType === prior.malType && row.format === prior.format,
      `scope_parent_identity_changed:${row.malId}`);
    }
    for (const ref of refs) {
      check(same(byMal.get(ref.malId), priorByMal.get(ref.malId)),
        `scope_target_changed:${ref.malId}`);
    }
  }
  const source = verifyFrozenSourceSeal(preflight, certificate.source.readyPath);
  check(same(source, certificate.source) &&
    certificate.source.sourceHead === preflight.sourceHead &&
    certificate.source.sourceFilesSha256 === preflight.sourceFilesSha256,
  'source_receipt_invalid');
  const issuedAt = Date.parse(certificate.issuedAt);
  check(Number.isFinite(issuedAt) && certificate.issuedAt === new Date(issuedAt).toISOString(),
    'certificate_time_invalid');
  const certifiedByMal = new Map(certificate.rows.map(row => [row.malId, row]));
  check(certifiedByMal.size === certificate.rows.length &&
    new Set(certificate.rows.map(row => row.anilistId)).size === certificate.rows.length &&
    new Set(refs.map(row => row.malId)).size === certificate.rows.length,
  'certificate_duplicate_ids');
  for (const ref of refs) {
    let item = ref.row;
    if (!item) {
      check(typeof ref.path === 'string' && sha(bytes(ref.path)) === ref.sha256,
        `preflight_shard_seal_invalid:${ref.malId}`);
      item = read(ref.path);
      check(item.malId === ref.malId && item.anilistId === ref.anilistId,
        `preflight_shard_identity_invalid:${ref.malId}`);
    }
    const claimed = certifiedByMal.get(item.malId);
    check(claimed?.anilistId === item.anilistId && claimed.verdict === 'mapping_verified' &&
      claimed.currentSourceCertified === false && claimed.issuedAt === certificate.issuedAt,
    `certificate_row_missing_or_invalid:${item.malId}`);
    const recomputed = await verifyRow(item, { ledgerByMal: byMal, source, nowMs: issuedAt });
    check(same(recomputed, claimed), `certificate_row_replay_mismatch:${item.malId}`);
  }
  const reportSha256 = sha(certificateBytes);
  const changed = new Set(certifiedByMal.keys());
  const rows = parent.rows.map(row => {
    const proof = certifiedByMal.get(row.malId);
    if (!proof) return row;
    check(row.status === 'verified_retained_evidence' && row.queue === 'preserve_verified' &&
      row.anilistId === proof.anilistId && !row.runtimeMappingProof?.runtimeMappingVerified &&
      row.independent?.reportSha256 === proof.priorReportSha256,
    `selection_state_changed:${row.malId}`);
    return { ...row,
      latestMappingCheck: { verdict: 'verified', mappingOnly: true,
        certificateSha256: reportSha256, issuedAt: proof.issuedAt,
        selectedHash: proof.selectedHash, selectedFiles: proof.selectedFiles,
        tracker: proof.tracker, sourceHead: proof.sourceHead,
        sourceFilesSha256: proof.sourceFilesSha256 },
      runtimeMappingProof: { version: 'sealed-retained-file-runtime-mapping-v1',
        runtimeMappingVerified: true, evidenceScope: 'retained_exact_selected_file_mapping_only',
        certificatePath: config.certificate, certificateSha256: reportSha256,
        priorReportSha256: proof.priorReportSha256,
        priorProbeSha256: proof.priorProbeSha256,
        rawTorrentSha256: proof.rawTorrentSha256,
        manifestSha256: proof.manifestSha256,
        selectedHash: proof.selectedHash, selectedFiles: proof.selectedFiles,
        trackerReceiptSha256: proof.tracker.receiptSha256,
        trackerMeasuredAt: proof.tracker.measuredAt,
        sourceHead: proof.sourceHead, sourceFilesSha256: proof.sourceFilesSha256 } };
  });
  check(rows.length === 10000 && rows.filter((row, index) => !same(row, parent.rows[index])).length === changed.size,
    'changed_row_scope_invalid');
  const statuses = rows.reduce((counts, row) => {
    counts[row.status] = (counts[row.status] || 0) + 1;
    return counts;
  }, {});
  check(Object.keys(statuses).length === Object.keys(parent.summary.statuses).length &&
    Object.entries(parent.summary.statuses).every(([status, count]) => statuses[status] === count) &&
    rows.every(row => row.currentSourceCertified === false),
    'selection_counts_or_current_source_changed');
  const runtimeMapping = { proven: 0, explicitlyUnproven: 0, notAssessed: 0 };
  for (const row of rows) {
    if (row.status !== 'verified_retained_evidence') continue;
    const historical = row.independent?.runtimeMappingProof;
    if (row.runtimeMappingProof?.runtimeMappingVerified === true ||
        row.latestStrictCheck?.runtimeMappingVerified === true || historical?.status === 'verified') runtimeMapping.proven++;
    else if (row.runtimeMappingProof?.runtimeMappingVerified === false ||
        row.latestStrictCheck?.runtimeMappingVerified === false || historical?.status === 'unproven' ||
        row.independent?.counts?.selectedRuntimeFileMappingUnproven) runtimeMapping.explicitlyUnproven++;
    else runtimeMapping.notAssessed++;
  }
  const ledger = { ...parent, version: 'full-mal-retained-runtime-mapping-refresh-v1',
    parentLedgerSha256: sha(parentBytes), certificateSha256: reportSha256,
    summary: { ...parent.summary, statuses, addedRuntimeMappingProofs: changed.size,
      runtimeMapping, fullCatalogCertified: false,
      limitation: 'Retained exact selected files have mapping proof at the frozen source and measured tracker time. No full-picker rerun or end-to-end current-source certification.' },
    rows };
  return { ledger, summary: { parentLedgerSha256: sha(parentBytes), certificateSha256: reportSha256,
    changedMalIds: [...changed].sort((a, b) => a - b), statuses, runtimeMapping } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const configPath = process.argv[2];
  check(configPath && process.argv.length === 3, 'usage: node benchmark-runtime-mapping-direct-reconcile.mjs CONFIG.json');
  const config = read(configPath);
  check(config.output && config.summaryOutput && config.output !== config.summaryOutput &&
    !fs.existsSync(config.output) && !fs.existsSync(config.summaryOutput), 'outputs_must_be_new');
  const result = await reconcileDirectMapping(config);
  for (const [file, value] of [[config.output, result.ledger], [config.summaryOutput, result.summary]]) {
    const temp = `${file}.tmp-${process.pid}`;
    try {
      fs.writeFileSync(temp, JSON.stringify(value, null, 2), { flag: 'wx' });
      renameWithRetry(fs.renameSync.bind(fs), temp, file);
    } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
  }
  console.log(JSON.stringify({ output: config.output, sha256: sha(bytes(config.output)),
    changedCount: result.summary.changedMalIds.length,
    statuses: result.summary.statuses,
    runtimeMapping: result.summary.runtimeMapping }, null, 2));
}
