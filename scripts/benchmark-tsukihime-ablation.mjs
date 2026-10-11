// Benchmark-only Tsukihime A/B. Captures Wave E before merge; never patches product files.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL, fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const clone = value => JSON.parse(JSON.stringify(value))

export function diagnosticSource (source, sourcePath) {
  source = source.replace(/\r\n/g, '\n')
  const replaceOne = (needle, replacement) => {
    if (source.split(needle).length !== 2) throw new Error(`diagnostic_seam_changed:${needle.slice(0, 40)}`)
    source = source.replace(needle, replacement)
  }
  replaceOne("import { SEASONAL } from '@/modules/bridge.js'", 'const SEASONAL = globalThis.__tsukihimeAbSeasonal')
  source = source.replace(/from (['"])(\.[^'"]+)\1/g,
    (_all, quote, relative) => `from ${quote}${pathToFileURL(path.resolve(path.dirname(sourcePath), relative)).href}${quote}`)
  replaceOne('  const recordWave = (wave, v) => {',
    '  const recordWave = (wave, v) => {\n    globalThis.__tsukihimeAbCapture?.({ type: "wave", wave, host: v.host, items: structuredClone(v.items || []), count: v.count, ok: v.ok, timedOut: v.timedOut })')
  replaceOne('  items = tagForeignReleases(items)\n  const waveE = hostsInWave(hosts, \'E\')',
    '  items = tagForeignReleases(items)\n  globalThis.__tsukihimeAbCapture?.({ type: "preE", items: structuredClone(items), target: structuredClone(target) })\n  const waveE = hostsInWave(hosts, \'E\')')
  replaceOne('      if (fansub.items.length) items = mergeByHash(items, fansub.items)',
    '      globalThis.__tsukihimeAbCapture?.({ type: "fansubF", items: structuredClone(fansub.items) })\n      if (fansub.items.length) items = mergeByHash(items, fansub.items)')
  replaceOne('  // Single final rank/pick after all scheduled waves (+ rematch). Prefer English;',
    '  globalThis.__tsukihimeAbCapture?.({ type: "postF", items: structuredClone(items), waves: structuredClone(waves) })\n  // Single final rank/pick after all scheduled waves (+ rematch). Prefer English;')
  replaceOne('  items = tagForeignReleases(items)\n  const pick = await pickAcceptableRelease(items, target, seasonalSettings, ledgerOpts)',
    '  items = tagForeignReleases(items)\n  globalThis.__tsukihimeAbCapture?.({ type: "final", items: structuredClone(items) })\n  const pick = await pickAcceptableRelease(items, target, seasonalSettings, ledgerOpts)')
  return source + '\nexport { tagForeignReleases as diagnosticTagForeignReleases, releaseGroupOf as diagnosticReleaseGroupOf }\n'
}

export function replayCapturedWaves (events, { mergeByHash, tagForeignReleases, isFansubGroup, releaseGroupOf }) {
  const sole = type => {
    const found = events.filter(e => e.type === type)
    if (found.length !== 1) throw new Error(`capture_${type}_count:${found.length}`)
    return found[0]
  }
  const preE = sole('preE')
  const postF = sole('postF')
  const final = sole('final')
  const extended = events.filter(e => e.type === 'wave' && e.wave === 'E')
  // Captures from before Tokyo Toshokan's removal also carry its wave; it merges like any
  // other extended host. Only TsukiHime, the arm under test, must be present.
  if (!extended.some(e => e.host === 'tsukihime')) throw new Error('capture_missing_extended_host')
  const applyExtended = (includeTsukihime) => extended.reduce((items, event) =>
    event.host === 'tsukihime' && !includeTsukihime ? items : mergeByHash(items, event.items || []), clone(preE.items))
  const onBeforeF = applyExtended(true)
  const offBeforeF = applyExtended(false)
  const fWave = postF.waves.find(w => w.wave === 'F')
  const hasTier = items => items.some(item => isFansubGroup(releaseGroupOf(item)))
  let offInconclusive = null
  let offBeforeFinal = offBeforeF
  if (fWave?.skipped === 'tier_filled' && !hasTier(offBeforeF)) offInconclusive = 'off_arm_requires_uncaptured_fansub_followup'
  else if (fWave && !fWave.skipped && !hasTier(offBeforeF)) {
    // On-arm F result is included in postF, but not separately retained by recordWave.
    // Its own pre-merge source output must be captured to replay this branch.
    const f = events.filter(e => e.type === 'fansubF')
    if (f.length !== 1) offInconclusive = 'fansub_followup_results_not_captured'
    else offBeforeFinal = mergeByHash(offBeforeFinal, f[0].items)
  }
  const onFinal = tagForeignReleases(clone(postF.items))
  if (JSON.stringify(onFinal) !== JSON.stringify(final.items)) throw new Error('on_final_capture_mismatch')
  const offFinal = offInconclusive ? null : tagForeignReleases(offBeforeFinal)
  return { onFinal, offFinal, offInconclusive, onBeforeFCount: onBeforeF.length,
    offBeforeFCount: offBeforeF.length, onHash: sha(JSON.stringify(onFinal)),
    offHash: offFinal ? sha(JSON.stringify(offFinal)) : null }
}

function atomicJson (file, value) {
  const tmp = `${file}.tmp-${process.pid}`
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2))
  fs.renameSync(tmp, file)
}

async function main () {
  const args = process.argv.slice(2)
  const option = name => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1] }
  const idsArg = option('--ids')
  const outputArg = option('--out')
  if (!idsArg || !outputArg) throw new Error('usage: --ids 102351,143277 --out <new-or-resume-directory>')
  const ids = [...new Set(idsArg.split(',').map(Number))]
  if (!ids.length || ids.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new Error('invalid_ids')
  const output = path.resolve(outputArg)
  const baseline = 'D:/Projekty/Shiru-benchmark-tv-2026-09-09/.local/downloads/tv-mal-remediation'
  const sourcePath = path.join(root, 'common/modules/seasonal/grab/cascadeSearch.js')
  const sourceBytes = fs.readFileSync(sourcePath)
  const sourceSha256 = sha(sourceBytes)
  fs.mkdirSync(output, { recursive: true })
  const copyPath = path.join(output, 'cascade-diagnostic-copy.mjs')
  const copy = diagnosticSource(sourceBytes.toString(), sourcePath)
  if (fs.existsSync(copyPath) && fs.readFileSync(copyPath, 'utf8') !== copy) throw new Error('source_changed_since_checkpoint')
  if (!fs.existsSync(copyPath)) fs.writeFileSync(copyPath, copy)
  const { createStrictAutoGrabTransport } = await import('../.local/scripts/strict-autograb-transport.mjs')
  const { settings: appSettings } = await import('@/modules/settings.js')
  const { installRelationsSnapshotForReplay, resetRelationsCacheForTest } = await import('../common/modules/seasonal/grab/relations.js')
  const { installCuratedSizeCacheSnapshotForReplay, resetCuratedSizeCacheForTest } = await import('../common/modules/seasonal/grab/curatedSize.js')
  const { mergeByHash } = await import('../common/modules/seasonal/grab/mergeByHash.js')
  const { isFansubGroup } = await import('../common/modules/seasonal/grab/fansubTier.js')
  const { pickAcceptableRelease } = await import('../common/modules/seasonal/grab/pick.js')
  let transport
  globalThis.__tsukihimeAbSeasonal = new Proxy({}, { get: (_target, name) => (...values) => transport.seasonal[name](...values) })
  const diagnostic = await import(pathToFileURL(copyPath))
  const helpers = { mergeByHash, tagForeignReleases: diagnostic.diagnosticTagForeignReleases,
    releaseGroupOf: diagnostic.diagnosticReleaseGroupOf, isFansubGroup }
  const summaryPath = path.join(output, 'summary.json')
  let summary = fs.existsSync(summaryPath) ? JSON.parse(fs.readFileSync(summaryPath)) : {
    schema: 'tsukihime-premerge-ab-v1', diagnosticOnly: true, sourceSha256, ids, rows: [], startedAt: new Date().toISOString() }
  if (summary.sourceSha256 !== sourceSha256 || JSON.stringify(summary.ids) !== JSON.stringify(ids)) throw new Error('resume_inputs_changed')
  for (const id of ids) {
    const checkpointPath = path.join(output, `capture-${id}.json`)
    if (fs.existsSync(checkpointPath)) { console.log(`skip ${id} completed`); continue }
    const probePath = path.join(baseline, `probe-${id}.json`)
    const probeBytes = fs.readFileSync(probePath)
    const probe = JSON.parse(probeBytes)
    if (!probe.strictReplay?.cascade?.debug?.timings?.some(t => t.host === 'tsukihime')) throw new Error(`not_affected:${id}`)
    resetRelationsCacheForTest(); resetCuratedSizeCacheForTest()
    localStorage.removeItem('shiru:lastGroupByMedia')
    appSettings.value = clone(probe.benchmarkPolicy.globalSettings)
    const relation = probe.strictReplay.runtimeCache.relations
    const relationBytes = fs.readFileSync(path.join(baseline, relation.artifactPath))
    if (sha(relationBytes) !== relation.artifactSha256 || !installRelationsSnapshotForReplay(JSON.parse(relationBytes).snapshot).ok) throw new Error('relations_invalid')
    const curated = probe.strictReplay.runtimeCache.curatedSize
    if (sha(JSON.stringify(curated.snapshot)) !== curated.snapshotSha256 || !installCuratedSizeCacheSnapshotForReplay(curated.snapshot).ok) throw new Error('curated_invalid')
    transport = createStrictAutoGrabTransport({ fetchImpl: globalThis.fetch, rawFetchImpl: globalThis.fetch, timeoutMs: 15000 })
    const run = transport.beginRun({ diagnostic: 'tsukihime_ab', targetId: id })
    const events = []
    globalThis.__tsukihimeAbCapture = event => events.push(event)
    let cascade, trace
    // A picker-only diagnostic: an older snapshot replays as it is (label-replay policy in
    // scripts/benchmark-stages.mjs replayTargetSnapshot).
    try {
      cascade = await diagnostic.cascadeSearch(clone(probe.targetSnapshot), probe.benchmarkPolicy.settings,
        { modal: false, serial: true, requestGapMs: 600, ledger: { isSeenHash: () => false, isClaimed: () => false } })
      trace = await transport.endRun(run)
    } finally {
      globalThis.__tsukihimeAbCapture = null
      transport.releaseRun(run)
    }
    const replay = replayCapturedWaves(events, helpers)
    const onPoolSame = JSON.stringify(replay.onFinal) === JSON.stringify(cascade.items)
    if (!onPoolSame) throw new Error(`on_replay_pool_mismatch:${id}`)
    const ledger = { isSeenHash: () => false, isClaimed: () => false }
    const offPick = replay.offFinal ? await pickAcceptableRelease(replay.offFinal, clone(probe.targetSnapshot), probe.benchmarkPolicy.settings, ledger) : null
    const row = { id, probeSha256: sha(probeBytes), sourceSha256, capturedAt: new Date().toISOString(), events,
      trace, on: { selectedHash: cascade.item?.infoHash || null, poolSha256: replay.onHash, ok: !!cascade.ok },
      off: { selectedHash: offPick?.item?.infoHash || null, poolSha256: replay.offHash,
        ok: offPick?.ok ?? null, inconclusive: replay.offInconclusive },
      note: 'Picker-only diagnostic; independent file/availability/runtime verification still required for any changed winner.' }
    atomicJson(checkpointPath, row)
    summary.rows.push({ id, capture: path.basename(checkpointPath), captureSha256: sha(fs.readFileSync(checkpointPath)),
      on: row.on, off: row.off })
    summary.updatedAt = new Date().toISOString()
    atomicJson(summaryPath, summary)
    console.log(`${summary.rows.length}/${ids.length} id=${id} on=${row.on.selectedHash || '-'} off=${row.off.selectedHash || row.off.inconclusive || '-'}`)
  }
  summary.finishedAt = new Date().toISOString()
  atomicJson(summaryPath, summary)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
