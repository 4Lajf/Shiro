import fs from 'node:fs'
import path from 'node:path'
await import('../.local/scripts/library-search-audit.mjs')
const { pickAcceptableRelease } = await import('../common/modules/seasonal/grab/pick.js')
const { installRelationsSnapshotForReplay, resetRelationsCacheForTest } = await import('../common/modules/seasonal/grab/relations.js')
const { installCuratedSizeCacheSnapshotForReplay, resetCuratedSizeCacheForTest } = await import('../common/modules/seasonal/grab/curatedSize.js')
const { settings } = await import('@/modules/settings.js')
const directory = '.local/downloads/extended-rescue-five'
const summary = JSON.parse(fs.readFileSync(path.join(directory, 'summary.json')))
const rows = []
for (const row of summary.rows) {
  const saved = JSON.parse(fs.readFileSync(path.join(directory, `${row.id}.json`)))
  const probe = JSON.parse(fs.readFileSync(path.join(summary.baseline, `probe-${row.id}.json`)))
  settings.value = probe.benchmarkPolicy.globalSettings
  localStorage.removeItem('shiru:lastGroupByMedia')
  resetRelationsCacheForTest(); resetCuratedSizeCacheForTest()
  installRelationsSnapshotForReplay(JSON.parse(fs.readFileSync(path.join(summary.baseline, probe.strictReplay.runtimeCache.relations.artifactPath))).snapshot)
  installCuratedSizeCacheSnapshotForReplay(probe.strictReplay.runtimeCache.curatedSize.snapshot)
  const unknown = saved.hostResults.flatMap(host => host.items).filter(item => !/^[a-f0-9]{40}$/i.test(item.infoHash || ''))
  const prohibited = []
  const prior = globalThis.fetch
  globalThis.fetch = async url => { prohibited.push(String(url)); throw new Error('offline_diagnostic_no_primary_fetch') }
  let pick
  try { pick = await pickAcceptableRelease(unknown, saved.target, probe.benchmarkPolicy.settings, { isSeenHash: () => false, isClaimed: () => false }) }
  finally { globalThis.fetch = prior }
  rows.push({ ...row, unknownHashRows: unknown.length, unknownHashListingAcceptable: pick.ok,
    unknownHashListingReason: pick.reason, unknownHashCandidate: pick.item || null,
    blockedOfflineFetches: prohibited })
}
const analysis = { diagnosticOnly: true, sourceUnchanged: summary.sourceUnchanged,
  timingCorrection: 'Passed15s base host budget and15s request deadline. Existing production hostBudget forces Tokyo20s; FMA Tokyo actually timed out at20.001s. Other Tokyo responses arrived before15s. Tsuki effective budget15s. No runtime budget was changed.',
  identityLimitation: 'Tokyo returned torrent URLs without infoHash. Hash overlap/novelty is unknown for those rows; they were not silently classified duplicate. Offline real-picker check below measures listing acceptability; current shared delivery requires a valid hash before inspection, so any such accepted row needs an additional production identity-resolution mechanism.',
  rows, totals: rows.reduce((a, row) => { for (const h of row.hosts) { const s = a.hosts[h.host] ||= { rows: 0, uniqueHashesSummedPerTarget: 0, novelHashesSummedPerTarget: 0, milliseconds: 0, timeouts: 0 }; s.rows += h.rows; s.uniqueHashesSummedPerTarget += h.uniqueHashes; s.novelHashesSummedPerTarget += h.novelHashes; s.milliseconds += h.milliseconds; s.timeouts += Number(h.timedOut) } a.unknownHashRows += row.unknownHashRows; a.verifiedRescues += Number(row.verifiedRescue); return a }, { hosts: {}, unknownHashRows: 0, verifiedRescues: 0 }) }
fs.writeFileSync(path.join(directory, 'analysis.json'), JSON.stringify(analysis, null, 2))
console.log(JSON.stringify(analysis, null, 2))
