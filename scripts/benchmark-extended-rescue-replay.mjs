import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
const fetchImpl = globalThis.fetch
const inspectorRoot = new URL('file:///D:/Projekty/Shiru-benchmark-general/')
const { verifySelectedTorrentFiles } = await import(new URL('.local/scripts/library-search-audit.mjs', inspectorRoot))
const { parseTokyoToshoFeed } = await import('../electron/src/main/seasonal/tokyotoshoParse.js')
const { tagForeignReleases } = await import(new URL('common/modules/seasonal/grab/cascadeSearch.js', inspectorRoot))
const { mergeByHash } = await import(new URL('common/modules/seasonal/grab/mergeByHash.js', inspectorRoot))
const { selectVerifiedRelease } = await import(new URL('common/modules/seasonal/grab/verifiedSelection.js', inspectorRoot))
const { installRelationsSnapshotForReplay, resetRelationsCacheForTest } = await import(new URL('common/modules/seasonal/grab/relations.js', inspectorRoot))
const { installCuratedSizeCacheSnapshotForReplay, resetCuratedSizeCacheForTest } = await import(new URL('common/modules/seasonal/grab/curatedSize.js', inspectorRoot))
const { settings } = await import('@/modules/settings.js')
const source = '.local/downloads/extended-rescue-five'
const output = '.local/downloads/extended-rescue-base32-pinned-replay'
if (fs.existsSync(output)) throw new Error('Replay output already exists')
fs.mkdirSync(output, { recursive: true })
for (const name of ['selected-torrent-metadata', 'selected-torrent-metadata-cache']) {
  if (fs.existsSync(path.join(source, name))) fs.cpSync(path.join(source, name), path.join(output, name), { recursive: true })
}
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const original = JSON.parse(fs.readFileSync(path.join(source, 'summary.json')))
const parserFile = 'electron/src/main/seasonal/tokyotoshoParse.js'
const summary = { diagnosticOnly: true, inspectorRoot: inspectorRoot.href, parserSha256: sha(fs.readFileSync(parserFile)),
  sourceReplay: source, sourceRequests: 0, startedAt: new Date().toISOString(), rows: [] }
for (const row of original.rows) {
  const saved = JSON.parse(fs.readFileSync(path.join(source, `${row.id}.json`)))
  const probe = JSON.parse(fs.readFileSync(path.join(original.baseline, `probe-${row.id}.json`)))
  settings.value = probe.benchmarkPolicy.globalSettings
  localStorage.removeItem('shiru:lastGroupByMedia')
  resetRelationsCacheForTest(); resetCuratedSizeCacheForTest()
  installRelationsSnapshotForReplay(JSON.parse(fs.readFileSync(path.join(original.baseline, probe.strictReplay.runtimeCache.relations.artifactPath))).snapshot)
  installCuratedSizeCacheSnapshotForReplay(probe.strictReplay.runtimeCache.curatedSize.snapshot)
  const priorHashes = new Set(probe.strictReplay.cascade.candidatePool.map(item => item.infoHash))
  let rows = []
  for (const host of saved.hostResults) {
    if (host.host !== 'tokyotosho') { rows = mergeByHash(rows, host.items); continue }
    // Replay only responses actually returned by the completed original host call.
    if (host.timedOut) continue
    for (const response of host.rawResponses) {
      const bytes = fs.readFileSync(path.join(source, response.bodyPath))
      if (sha(bytes) !== response.sha256 || response.error || response.capped) throw new Error('raw_source_receipt_invalid')
      if (response.status === 200) rows = mergeByHash(rows, parseTokyoToshoFeed(bytes.toString('utf8')))
    }
  }
  const novel = tagForeignReleases(rows.filter(item => /^[a-f0-9]{40}$/i.test(item.infoHash || '') && !priorHashes.has(item.infoHash)))
  const selection = await selectVerifiedRelease({ items: novel, target: saved.target, settings: probe.benchmarkPolicy.settings,
    ledger: { isSeenHash: () => false, isClaimed: () => false },
    inspectCandidate: (item, result) => verifySelectedTorrentFiles({ ...item, matchedEpisode: result.pick?.winner?.matchedEpisode }, saved.target, { progressDir: output, fetchImpl }) })
  fs.writeFileSync(path.join(output, `${row.id}.json`), JSON.stringify({ target: saved.target, candidates: novel, selection, parentProbeSha256: saved.parentProbeSha256 }))
  summary.rows.push({ id: row.id, title: row.title, novelHashes: novel.length, verifiedRescue: selection.ok, reason: selection.reason,
    attempts: selection.attempts.map(attempt => ({ hash: attempt.result.item.infoHash, title: attempt.result.item.title, decision: attempt.decision, reason: attempt.reason })) })
  fs.writeFileSync(path.join(output, 'summary.json'), JSON.stringify(summary, null, 2))
  console.log(`${row.id} novel=${novel.length} verified=${selection.ok} attempts=${selection.attempts.length} reason=${selection.reason}`)
}
summary.finishedAt = new Date().toISOString()
summary.parserUnchanged = sha(fs.readFileSync(parserFile)) === summary.parserSha256
fs.writeFileSync(path.join(output, 'summary.json'), JSON.stringify(summary, null, 2))
