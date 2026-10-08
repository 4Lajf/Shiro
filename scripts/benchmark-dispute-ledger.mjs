import { createHash } from 'node:crypto';
import { access, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const sha = value => createHash('sha256').update(value).digest('hex');
const fail = message => { throw new Error(message); };
const [parentPath, outputPath, ...proposalPaths] = process.argv.slice(2);
if (!parentPath || !outputPath || proposalPaths.length < 1) {
  fail('Usage: node scripts/benchmark-dispute-ledger.mjs PARENT OUTPUT PROPOSAL...');
}
const parentBytes = await readFile(parentPath);
const parentHash = sha(parentBytes);
const parent = JSON.parse(parentBytes);
if (parent.rows?.length !== 10000 || new Set(parent.rows.map(row => row.malId)).size !== 10000) {
  fail('Parent must contain exactly 10000 distinct MAL rows');
}
const parentById = new Map(parent.rows.map(row => [row.malId, row]));
const proposals = [];
const changes = new Map();
for (const proposalPath of proposalPaths) {
  const proposalBytes = await readFile(proposalPath);
  const proposal = JSON.parse(proposalBytes);
  if (proposal.diagnosticOnly !== true || proposal.applied !== false || proposal.parentSha256 !== parentHash) {
    fail(`Proposal status or parent receipt mismatch: ${proposalPath}`);
  }
  if (path.resolve(proposal.parentPath) !== path.resolve(parentPath)) fail(`Proposal parent path mismatch: ${proposalPath}`);
  for (const key of ['audit', 'ab']) {
    if (!proposal[`${key}Path`]) continue;
    const actual = sha(await readFile(proposal[`${key}Path`]));
    if (actual !== proposal[`${key}Sha256`]) fail(`${key} receipt mismatch: ${proposalPath}`);
  }
  const ids = proposal.rows?.map(row => row.malId);
  if (!Array.isArray(ids) || ids.length === 0 || ids.length !== new Set(ids).size ||
      JSON.stringify([...ids].sort((a,b) => a-b)) !== JSON.stringify([...proposal.ids].sort((a,b) => a-b))) {
    fail(`Proposal ID set mismatch: ${proposalPath}`);
  }
  for (const item of proposal.rows) {
    const original = parentById.get(item.malId);
    if (!original || item.malId === 1639 || changes.has(item.malId)) fail(`Invalid/duplicate disputed ID: ${item.malId}`);
    if (sha(JSON.stringify(original)) !== item.originalRowSha256 ||
        original.status !== 'verified_retained_evidence' || original.status !== item.expectedStatus ||
        original.queue !== item.expectedQueue || original.anilistId !== item.anilistId) {
      fail(`Original disputed row receipt mismatch: ${item.malId}`);
    }
    const proposed = item.proposed;
    if (proposed?.status !== 'unproven' || proposed.queue !== 'faulty_match_verification' ||
        proposed.currentSourceCertified !== false || !proposed.reasons?.length ||
        !proposed.dispute?.reason || !proposed.dispute?.source) {
      fail(`Invalid disputed verdict: ${item.malId}`);
    }
    changes.set(item.malId, proposed);
  }
  proposals.push({ path: path.resolve(proposalPath), sha256: sha(proposalBytes), version: proposal.version, ids });
}
const rows = parent.rows.map(row => {
  const proposed = changes.get(row.malId);
  return proposed ? { ...row, ...proposed } : row;
});
for (let index = 0; index < rows.length; index++) {
  const oldRow = parent.rows[index];
  if (!changes.has(oldRow.malId) && JSON.stringify(rows[index]) !== JSON.stringify(oldRow)) fail(`Untargeted row changed: ${oldRow.malId}`);
  if (changes.has(oldRow.malId)) {
    for (const key of ['baseline', 'independent', 'latestStrictCheck', 'runtimeMappingProof']) {
      if (JSON.stringify(rows[index][key]) !== JSON.stringify(oldRow[key])) fail(`Historical evidence changed: ${oldRow.malId}/${key}`);
    }
  }
}
const statuses = {};
for (const row of rows) statuses[row.status] = (statuses[row.status] ?? 0) + 1;
if (Object.values(statuses).reduce((a,b) => a+b,0) !== 10000 ||
    statuses.verified_retained_evidence !== parent.summary.statuses.verified_retained_evidence - changes.size ||
    statuses.unproven !== parent.summary.statuses.unproven + changes.size) fail('Status partition mismatch');
for (const [status, count] of Object.entries(parent.summary.statuses)) {
  if (status === 'verified_retained_evidence' || status === 'unproven') continue;
  if (statuses[status] !== count) fail(`Unexpected count changed: ${status}`);
}
const runtimeMapping = { proven: 0, explicitlyUnproven: 0, notAssessed: 0 };
for (const row of rows) {
  if (row.status !== 'verified_retained_evidence') continue;
  const proof = row.independent?.runtimeMappingProof;
  if (row.runtimeMappingProof?.runtimeMappingVerified === true ||
      row.latestStrictCheck?.runtimeMappingVerified === true || proof?.status === 'verified') runtimeMapping.proven++;
  else if (row.runtimeMappingProof?.runtimeMappingVerified === false ||
      row.latestStrictCheck?.runtimeMappingVerified === false || proof?.status === 'unproven' ||
      row.independent?.counts?.selectedRuntimeFileMappingUnproven) runtimeMapping.explicitlyUnproven++;
  else runtimeMapping.notAssessed++;
}
const result = {
  version: 'full-mal-disputed-selection-correction-v1',
  diagnosticOnly: true,
  finalResolved: false,
  parentLedgerSha256: parentHash,
  proposals,
  summary: { ...parent.summary, statuses, correctedFalsePositiveSelections: changes.size,
    runtimeMapping, fullCatalogCertified: false,
    limitation: 'Disputed historical selections are uncertified. Remaining verified selections are point-in-time evidence, not current-source certificates.' },
  correctedIds: [...changes.keys()].sort((a,b) => a-b),
  rows,
};
const encoded = `${JSON.stringify(result, null, 2)}\n`;
const temporary = `${outputPath}.tmp-${process.pid}`;
try { await access(outputPath); fail(`Output already exists: ${outputPath}`); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
await writeFile(temporary, encoded, { flag: 'wx' });
try {
  for (let attempt = 0; ; attempt++) {
    try { await rename(temporary, outputPath); break; }
    catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error.code) || attempt >= 8) throw error;
      await delay(40 * (attempt + 1));
    }
  }
} finally {
  try { await unlink(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
}
console.log(JSON.stringify({ outputPath: path.resolve(outputPath), sha256: sha(encoded), summary: result.summary, correctedIds: result.correctedIds }, null, 2));
