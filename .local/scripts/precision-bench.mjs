/**
 * Legacy precision diagnostic for coverage corpora — was the release we accepted the right one.
 *
 * Every number tracked so far measures **coverage**: did we find *a* release. Nothing measured
 * precision, and that blind spot hid a real defect — for a show whose title ends in a bare
 * number, a release of episode N was accepted as *whatever episode was asked for*. Coverage
 * cannot see it, because the failure is accepting too much.
 *
 * ## Not a certification tool
 *
 * This predates the immutable accepted ledger. Its replay is useful for local regression
 * diagnosis, but it cannot prove that a benchmark's matches are real or that AutoGrab would
 * select the row. Use `pnpm report:seasonal-benchmark -- --dir <run> --require-mal-universe --expect <N>`
 * for the auditable headline; that command rejects capped/legacy rows and independently
 * replays every persisted accepted candidate against its frozen target snapshot.
 *
 * ## Fully offline
 *
 * Neither mode touches the network:
 *
 *   --aggregate   reads the `precision` / `nonSeadexCount` the probe already recorded
 *   --replay      re-resolves the recorded rows through the current resolver
 *
 * The corpus is unusually well suited to this: `precision` is persisted **uncapped** (258 rows
 * on the worst entry) with each release title verbatim, so the *bad* side is exact rather than
 * sampled, and `nonSeadexCount` supplies the accept denominator.
 *
 * Three things still need the network, and this tool says so rather than implying otherwise:
 *
 *   1. A fresh figure after a change that alters *queries* (the stem variants) — different
 *      queries return different rows, and replay holds rows fixed.
 *   2. Violations among rows never recorded: `acceptedSample` is capped at 8 and 7,159 of
 *      9,656 entries hit that cap, so the *clean* side is under-sampled.
 *   3. Which release AutoGrab would actually pick — `acceptedSample` is insertion-ordered, not
 *      ranked, so "would the user receive the wrong file" is strictly narrower than what this
 *      measures and is not answerable from the current corpus.
 *
 * ## Two headline numbers, on purpose
 *
 * micro (row-weighted) tracks regressions; macro (entry-weighted) stops one flooded franchise
 * entry from dominating. A Dragon Ball Z movie target alone carries 258 of the violations, so a
 * fix that cleaned it up would move micro as much as fixing 200 ordinary entries.
 *
 * ## The recorded figure understates
 *
 * Recorded violations were computed with an ad-hoc "two numbers near a dash" batch test that
 * matched `No. 6 - 06` and `Boku no Hero Academia 2 - 02` and skipped the episode check on
 * precisely the rows the bypass was mis-resolving. `precision-rules.mjs` now reads the span
 * with `releaseEpisodeSpan` instead, so `--replay` finds violations `--aggregate` cannot. The
 * corpus-wide corrected figure needs a re-probe; until then the two modes are not comparable
 * and the output labels which rule produced which number.
 *
 * Usage (from repo root):
 *   node --import ./scripts/shiru-node-hooks.mjs ./.local/scripts/precision-bench.mjs \
 *     --dir .local/downloads/mal-top-coverage --aggregate
 *   … --replay              re-resolve recorded rows with the current tree
 *   … --ids 10161,153288    limit to these entries
 *   … --json out.json       write the full result for diffing two runs
 *   … --verbose             print every violation
 *   … --sample 0           name every row rather than the first 40 of each list
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { precisionViolations, replayRawSearchTitles } from './precision-rules.mjs'
import { parseReleaseTitle } from '../../common/modules/anime/anitomyParse.js'
import { resolveReleaseToTarget } from '../../common/modules/seasonal/grab/resolve.js'
import { collectTitleSources, expandTitleVariants, isLatinSearchable } from '../../common/modules/seasonal/grab/titleNormalize.js'
import { ownEpisodeRenumbering, resolveAbsoluteEpisodeForTarget, resolveTvSlotEpisodeForTarget, priorPartOffset } from '../../common/modules/seasonal/grab/episodeMapping.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

function parseArgs (argv) {
  const out = { dir: '', aggregate: false, replay: false, ids: '', json: '', verbose: false, sample: 40 }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dir') out.dir = argv[++i] || ''
    else if (a === '--aggregate') out.aggregate = true
    else if (a === '--replay') out.replay = true
    else if (a === '--ids') out.ids = argv[++i] || ''
    else if (a === '--json') out.json = argv[++i] || ''
    else if (a === '--verbose') out.verbose = true
    // Named rows are capped so the console stays readable. `--sample 0` lifts the cap, which is
    // what diffing two runs needs: a capped list is a prefix, and a prefix hides the one row
    // that differs whenever it falls past the cap.
    else if (a === '--sample') out.sample = Math.max(0, Number(argv[++i]) || 0)
  }
  if (!out.dir) throw new Error('--dir <coverage dir> is required')
  if (!out.aggregate && !out.replay) out.aggregate = true
  return out
}

const args = parseArgs(process.argv.slice(2))
const dir = path.isAbsolute(args.dir) ? args.dir : path.join(ROOT, args.dir)
const wantIds = new Set(args.ids.split(',').map((s) => Number(s.trim())).filter(Boolean))

/** MAL popularity bands, matching stats-watch.mjs so the two reports line up. */
const BANDS = [100, 1000, 3000, 10000]

const libFile = fs.readdirSync(dir).filter((f) => /^library-.*\.json$/.test(f)).sort()[0]
if (!libFile) throw new Error(`no library-*.json in ${dir}`)
const library = JSON.parse(fs.readFileSync(path.join(dir, libFile), 'utf8'))
/** @type {Map<number, any>} */
const media = new Map(library.entries.map((e) => [Number(e.id), e]))
const rankOf = new Map(library.entries.map((e) => [Number(e.id), Number(e.malRank) || null]))

function readProbes () {
  const out = []
  for (const f of fs.readdirSync(dir)) {
    if (!/^probe-\d+\.json$/.test(f)) continue
    let j
    try { j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) } catch { continue }
    if (wantIds.size && !wantIds.has(Number(j.id))) continue
    out.push(j)
  }
  return out
}

const pct = (n, d) => (d > 0 ? Number((100 * n / d).toFixed(3)) : null)

function aggregate (probes) {
  let accepts = 0
  let bad = 0
  let entriesWithAccepts = 0
  let entriesClean = 0
  const kinds = {}
  const byFormat = {}
  const bands = BANDS.map((to) => ({ to, accepts: 0, bad: 0, entries: 0, dirty: 0 }))

  for (const p of probes) {
    const n = Number(p.nonSeadexCount) || 0
    const v = Array.isArray(p.precision) ? p.precision : []
    if (n <= 0 && !v.length) continue
    accepts += n
    bad += v.length
    entriesWithAccepts++
    if (!v.length) entriesClean++
    for (const x of v) kinds[x.kind] = (kinds[x.kind] || 0) + 1

    const fmt = String(p.format || 'UNKNOWN')
    byFormat[fmt] ||= { accepts: 0, bad: 0, entries: 0, dirty: 0 }
    byFormat[fmt].accepts += n
    byFormat[fmt].bad += v.length
    byFormat[fmt].entries++
    if (v.length) byFormat[fmt].dirty++

    const rank = rankOf.get(Number(p.id))
    const b = rank != null ? bands.find((x) => rank <= x.to) : null
    if (b) { b.accepts += n; b.bad += v.length; b.entries++; if (v.length) b.dirty++ }
  }

  return {
    rule: 'recorded (probe-time; ad-hoc batch test, blind to the title-number class)',
    accepts,
    bad,
    entriesWithAccepts,
    entriesClean,
    micro: pct(accepts - bad, accepts),
    macro: pct(entriesClean, entriesWithAccepts),
    kinds,
    byFormat,
    bands: bands.map((b, i) => ({
      from: i === 0 ? 1 : BANDS[i - 1] + 1,
      to: b.to,
      accepts: b.accepts,
      bad: b.bad,
      entries: b.entries,
      micro: pct(b.accepts - b.bad, b.accepts),
      macro: pct(b.entries - b.dirty, b.entries)
    }))
  }
}

/**
 * Rebuild the probe's GrabTarget without the network.
 *
 * Same approach as `replay-miss-rows.mjs`: the values the probe *recorded* are reused verbatim
 * rather than re-derived from ani.zip, so replay measures the resolver with the mapping inputs
 * held fixed at what production actually saw.
 */
function replayTarget (entry, m) {
  const mappingTitles = Array.isArray(entry.mappingTitles) ? entry.mappingTitles : []
  const { searchPriority, matchTitles } = collectTitleSources(m, {}, { mappingTitles, localeTitleKeys: [] })
  const seasonHint = Number(entry.seasonHint) || undefined
  const expanded = expandTitleVariants(matchTitles, { forSearch: searchPriority, seasonHint })
  const mediaTitles = [m.title?.romaji, m.title?.english, m.title?.userPreferred, ...(m.synonyms || [])].filter(Boolean)
  const episode = Number(entry.episode) || 1
  const { priorPartEpisodes, priorChainComplete } = priorPartOffset(m, {
    resolveMedia: (id) => media.get(Number(id)) || null,
    titles: mediaTitles
  })
  // The same own-count renumbering every production builder applies (workQueue,
  // torrentSearch, the probe's buildTarget, the report replay): a continuous number that
  // stays within this entry's own count is its own episode, not evidence for the requested one.
  const absoluteEpisode = ownEpisodeRenumbering(resolveAbsoluteEpisodeForTarget({
    mappings: null,
    episode,
    titles: mediaTitles,
    format: m.format,
    episodes: m.episodes,
    priorPartEpisodes,
    priorChainComplete,
    seasonHint
  }), episode, m) || undefined
  const tvSlotEpisode = resolveTvSlotEpisodeForTarget({
    titles: mediaTitles,
    format: m.format,
    episodes: m.episodes
  }) || undefined
  const nativeTitles = [m.title?.native, ...(m.synonyms || []).filter((s) => !isLatinSearchable(s))].filter(Boolean)

  return {
    anilistId: m.id,
    titles: expanded.titles,
    searchQueries: expanded.searchQueries,
    searchPriority,
    mappingTitles,
    // The precision rules read this deliberately instead of `titles`: the expanded set is the
    // title pipeline's own output, and reading it back would let a bug there excuse its accepts.
    rawSearchTitles: replayRawSearchTitles(m, mappingTitles),
    nextEpisode: episode,
    progress: m.progress || 0,
    latestAired: m.episodes || episode,
    behind: 0,
    enabled: true,
    absoluteEpisode,
    tvSlotEpisode,
    seasonHint,
    displayTitle: m.title?.romaji || m.title?.english || String(m.id),
    title: m.title?.romaji || undefined,
    english: m.title?.english || undefined,
    listStatus: m.listStatus || undefined,
    resolution: '1080',
    year: Number(m.seasonYear || m.startDate?.year) || undefined,
    format: m.format || undefined,
    nativeTitles,
    mediaIsAdult: !!m.isAdult,
    mediaGenres: Array.isArray(m.genres) ? m.genres.slice() : undefined
  }
}

/**
 * Re-resolve every recorded row and re-derive violations with the current rules.
 *
 * Two row sources, answering different questions:
 *   `precision`      rows already known bad → how many did the change FIX
 *   `acceptedSample` rows that were clean   → did the change break any (NEW violations)
 *
 * A row that no longer resolves at all is counted separately: that is a coverage regression,
 * not a precision result, and conflating the two would let a fix that simply refuses more
 * look like a precision win.
 */
async function replay (probes) {
  const capOk = (list) => args.sample === 0 || list.length < args.sample
  let rowsChecked = 0
  let stillBad = 0
  let fixed = 0
  let newlyBad = 0
  let noLongerResolves = 0
  const fixedRows = []
  const newRows = []
  /** Clean rows the current tree refuses — a coverage cost, and useless unless named. */
  const refusedRows = []

  for (const p of probes) {
    const m = media.get(Number(p.id))
    if (!m) continue
    const target = replayTarget(p, m)

    const knownBad = new Set((Array.isArray(p.precision) ? p.precision : []).map((v) => String(v.title)))
    const rows = []
    for (const v of (Array.isArray(p.precision) ? p.precision : [])) rows.push({ title: String(v.title), wasBad: true, isPack: false })
    for (const a of (Array.isArray(p.acceptedSample) ? p.acceptedSample : [])) {
      const title = typeof a === 'string' ? a : a?.title
      if (!title || knownBad.has(String(title))) continue
      rows.push({ title: String(title), wasBad: false, isPack: !!a?.isPack, seadex: !!a?.seadex })
    }

    for (const r of rows) {
      rowsChecked++
      const parsed = await parseReleaseTitle(r.title)
      const resolved = await resolveReleaseToTarget(parsed, target, { seadex: !!r.seadex, releaseTitle: r.title })
      if (!resolved.ok) {
        // Refused now. For a known-bad row that is the desired outcome; for a clean row it is
        // a coverage regression, which `replay-miss-rows.mjs` is the instrument for.
        if (r.wasBad) {
          fixed++
          if (capOk(fixedRows)) fixedRows.push({ id: p.id, entry: p.title, title: r.title, reason: resolved.reason })
        } else {
          noLongerResolves++
          if (capOk(refusedRows)) refusedRows.push({ id: p.id, entry: p.title, title: r.title, reason: resolved.reason })
        }
        continue
      }
      // Still accepted — ask the rules whether it should have been.
      const v = precisionViolations([{ title: r.title, isPack: r.isPack, seadex: r.seadex }], target)
      if (v.length) {
        stillBad++
        if (!r.wasBad) { newlyBad++; if (capOk(newRows)) newRows.push({ id: p.id, entry: p.title, title: r.title, ...v[0] }) }
      } else if (r.wasBad) {
        fixed++
        if (capOk(fixedRows)) fixedRows.push({ id: p.id, entry: p.title, title: r.title, reason: 'resolves to an allowed episode' })
      }
    }
  }

  return {
    rule: 'current tree (releaseEpisodeSpan batch test)',
    rowsChecked,
    fixed,
    stillBad,
    newlyBad,
    noLongerResolves,
    fixedRows,
    newRows,
    refusedRows
  }
}

const probes = readProbes()
const result = { corpus: path.basename(dir), probes: probes.length }
const fullLedgerProbes = probes.filter((probe) => Array.isArray(probe.acceptedLedger) && probe.targetSnapshot).length

console.log(`corpus : ${result.corpus}`)
console.log(`probes : ${probes.length}${wantIds.size ? ` (filtered to ${wantIds.size} ids)` : ''}`)
console.log(`ledger : ${fullLedgerProbes}/${probes.length} full accepted ledgers (diagnostic only; not certification)`)

if (args.aggregate) {
  const a = aggregate(probes)
  result.aggregate = a
  console.log('')
  console.log(`=== recorded precision (${a.rule}) ===`)
  console.log(`  accepts        : ${a.accepts}`)
  console.log(`  violations     : ${a.bad}   ${JSON.stringify(a.kinds)}`)
  console.log(`  MICRO (rows)   : ${a.micro}%   ${a.accepts - a.bad} good / ${a.accepts}`)
  console.log(`  MACRO (entries): ${a.macro}%   ${a.entriesClean} clean / ${a.entriesWithAccepts}`)
  console.log('')
  console.log('  by MAL band        micro    macro   accepts   violations')
  for (const b of a.bands) {
    console.log(`   ${String(b.from).padStart(5)}-${String(b.to).padEnd(6)} ${String(b.micro ?? '-').padStart(7)}% ${String(b.macro ?? '-').padStart(7)}% ${String(b.accepts).padStart(9)} ${String(b.bad).padStart(12)}`)
  }
  console.log('')
  console.log('  by format')
  for (const [fmt, f] of Object.entries(a.byFormat).sort((x, y) => y[1].bad - x[1].bad)) {
    console.log(`   ${fmt.padEnd(10)} micro=${String(pct(f.accepts - f.bad, f.accepts) ?? '-').padStart(7)}%  macro=${String(pct(f.entries - f.dirty, f.entries) ?? '-').padStart(7)}%  violations=${f.bad}`)
  }
}

if (args.replay) {
  const r = await replay(probes)
  result.replay = r
  console.log('')
  console.log(`=== replay (${r.rule}) ===`)
  console.log(`  rows re-resolved      : ${r.rowsChecked}`)
  console.log(`  violations FIXED      : ${r.fixed}`)
  console.log(`  violations remaining  : ${r.stillBad}`)
  console.log(`  NEW violations        : ${r.newlyBad}   <- must be 0`)
  console.log(`  clean rows now refused: ${r.noLongerResolves}   <- coverage cost, see replay-miss-rows`)
  if (args.verbose && r.fixedRows.length) {
    console.log('')
    console.log('  fixed (sample):')
    for (const x of r.fixedRows) console.log(`   ${x.id} ${String(x.entry).slice(0, 26)} | ${String(x.title).slice(0, 62)} | ${x.reason}`)
  }
  if (r.newRows.length) {
    console.log('')
    console.log('  NEW violations (sample):')
    for (const x of r.newRows) console.log(`   ${x.id} ${String(x.entry).slice(0, 26)} | ${String(x.title).slice(0, 56)} | ${x.kind} got=${x.got} want=${x.want}`)
  }
  if (r.refusedRows.length) {
    console.log('')
    console.log('  clean rows now refused (coverage cost):')
    for (const x of r.refusedRows) console.log(`   ${x.id} ${String(x.entry).slice(0, 26)} | ${String(x.title).slice(0, 56)} | ${x.reason}`)
  }
}

if (args.json) {
  fs.writeFileSync(args.json, JSON.stringify(result, null, 2))
  console.log(`\nwrote ${args.json}`)
}
