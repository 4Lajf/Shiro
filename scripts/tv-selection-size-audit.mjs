// Explain exact policy arithmetic for changed hashes, using either frozen source tree.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
const [workspaceArg, rosterArg, casesArg, outputArg] = process.argv.slice(2)
if (!workspaceArg || !rosterArg || !casesArg || !outputArg) throw new Error('Usage: node --import <workspace-hooks> scripts/tv-selection-size-audit.mjs <workspace> <TV-roster> <affected-hashes.json> <new-output>')
const workspace = path.resolve(workspaceArg)
if (fs.existsSync(outputArg)) throw new Error('Choose a new output')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const rosterBytes = fs.readFileSync(rosterArg)
const roster = JSON.parse(rosterBytes)
const casesBytes = fs.readFileSync(casesArg)
const cases = JSON.parse(casesBytes).rows
const moduleAt = relative => import(pathToFileURL(path.join(workspace, relative)).href)
globalThis.fetch = async () => { throw new Error('No new size measurements in policy audit') }
const { parseReleaseTitle, applyIndexerMetadata } = await moduleAt('common/modules/anime/anitomyParse.js')
const { toRankCandidate } = await moduleAt('common/modules/seasonal/grab/rankCandidates.js')
const { bytesPerEpisode, episodeMinutesForSize, sizeBand, sizeBandScale, sizeMeasuresOneFile, SIZE_BAND_NAMES } = await moduleAt('common/modules/seasonal/grab/variety.js')
const { mergeByHash } = await moduleAt('common/modules/seasonal/grab/mergeByHash.js')
const { hydrateCuratedUnknownSizes, resetCuratedSizeCacheForTest, installCuratedSizeCacheSnapshotForReplay } = await moduleAt('common/modules/seasonal/grab/curatedSize.js')
const rows = []
for (const requested of cases) {
  const entry = roster.rows.find(row => row.id === requested.id)
  if (!entry || entry.format !== 'TV') throw new Error('Cases must belong to the sealed TV roster')
  const bytes = fs.readFileSync(entry.file)
  if (sha(bytes) !== entry.sha256) throw new Error('Probe digest mismatch')
  const probe = JSON.parse(bytes)
  const target = probe.targetSnapshot
  const savedSelections = probe.productionSelection?.deliverySelection?.attempts?.length
    ? probe.productionSelection.deliverySelection.attempts.map(attempt => attempt.selected)
    : probe.productionSelection?.selected ? [probe.productionSelection.selected] : []
  const pool = mergeByHash(structuredClone(probe.strictReplay.cascade.candidatePool), [])
  const curated = probe.strictReplay.runtimeCache.curatedSize
  resetCuratedSizeCacheForTest()
  if (sha(JSON.stringify(curated.snapshot)) !== curated.snapshotSha256 || !installCuratedSizeCacheSnapshotForReplay(curated.snapshot).ok) throw new Error('Invalid cached size evidence')
  if (probe.benchmarkPolicy.settings.autoGrabSize) await hydrateCuratedUnknownSizes(pool)
  for (const hash of requested.hashes) {
    const item = pool.find(row => row.infoHash?.toLowerCase() === hash.toLowerCase())
    if (!item) { rows.push({ id: entry.id, hash, error: 'candidate_not_in_original_pool' }); continue }
    const parsed = applyIndexerMetadata(await parseReleaseTitle(item.title), item)
    const candidate = toRankCandidate(item, parsed, { target, originalParsed: parsed })
    const minutes = episodeMinutesForSize(target)
    const perEpisode = bytesPerEpisode(candidate)
    const band = sizeBand(perEpisode, minutes)
    const ceiling = probe.benchmarkPolicy.settings.autoGrabSize || ''
    const savedProjection = savedSelections.find(selected => selected?.infoHash?.toLowerCase() === hash.toLowerCase())
    rows.push({ id: entry.id, hash, title: item.title, baseline: entry.outcome, partition: entry.partition,
      sourceSha256: entry.sha256, sizeInput: item.size, bytes: candidate.size,
      sizeIsPerFile: sizeMeasuresOneFile(candidate), episodesCovered: candidate.episodesCovered,
      originalParsedEpisode: parsed.episodeNumber ?? parsed.episode_number ?? null,
      isBatch: item.isBatch ?? null, episodeAddressed: item.episodeAddressed ?? false,
      targetEpisodes: target.episodes ?? null, targetLatestAired: target.latestAired ?? null,
      targetDuration: target.duration ?? null, episodeMinutes: minutes,
      savedProjectionEpisodesCovered: savedProjection?.episodesCovered ?? null,
      savedProjectionDiffersFromDenominator: savedProjection?.episodesCovered != null && savedProjection.episodesCovered !== candidate.episodesCovered,
      durationScale: sizeBandScale(minutes), bytesPerEpisode: perEpisode, band, ceiling,
      ceilingBytes: ({ tiny: 300e6, mini: 500e6, standard: 1500e6 }[ceiling] || 0) * sizeBandScale(minutes) || null,
      disposition: !SIZE_BAND_NAMES.includes(ceiling) ? 'unconfigured' : band === 'unknown' ? 'unknown'
        : SIZE_BAND_NAMES.indexOf(band) > SIZE_BAND_NAMES.indexOf(ceiling) ? 'exceeds' : 'within' })
  }
}
fs.writeFileSync(outputArg, JSON.stringify({ diagnosticOnly: true, workspace,
  runnerSha256: sha(fs.readFileSync(fileURLToPath(import.meta.url))), rosterSha256: sha(rosterBytes), casesSha256: sha(casesBytes),
  methodology: 'Exact saved merged listing plus validated cached-size state through frozen production byte/count/duration arithmetic. No fresh metadata. This does not establish content identity or liveness.',
  projectionLimitation: { description: 'Historical selected.episodesCovered is computed from the resolved requested episode, not the original release span. It is a diagnostic projection and cannot be used as size-policy evidence. This audit recomputes the actual production denominator from the strict pool and original parser.',
    source: '.local/scripts/library-search-audit.mjs:selectedCandidateRecord -> sortEngine.episodesCovered(outcome.parsed), after the picker replaced parsed.episodeNumber with the target episode',
    affectedIds: [...new Set(rows.filter(row => row.savedProjectionDiffersFromDenominator).map(row => row.id))] }, rows }, null, 2), { flag: 'wx' })
console.log(JSON.stringify({ output: outputArg, cases: rows.length }))
