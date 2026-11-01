// Does the search modal list what AutoGrab's target would? A fast-loop box script (one lane, the same args as
// .local/fastloop/box/reexec_fl.mjs), run sharded on Daytona by .local/fastloop/tools/modalcmp_shards.py, or locally on a few ids.
//
// Per recorded probe row of full-d4dac591 (MAL top 10k, episode 1) it builds four targets from the row's own target evidence
// (AniList media, ani.zip mapping, parent mapping) and runs the app's modal judging step (`judgeModalResults`, modalJudge.js)
// over the row's recorded candidate pool with each:
//   auto  - AutoGrab's queue target: grabTarget.js `buildGrabTarget` with workQueue.js's context;
//   old   - the modal target as torrentSearch.js built it at 9164647d (copied verbatim below, `latestAired: episode`);
//   new   - the modal target torrentSearch.js builds now (`buildGrabTarget` with the modal context);
//   probe - the benchmark probe's recorded target (row.targetSnapshot), the target every gate measured.
// A row lists a release when judgeModalResults returns it without `possibleMatch`. Nothing here fetches.
// Supersedes modal-vs-auto-target.mjs, which modelled the modal as the AutoGrab target minus three fields.
//
// --pool recorded (default): the row's recorded candidate pool. --pool replayed: the pool the commit's own cascade builds from the
// run's response store (reexec_fl.mjs's re-execution, network blocked), which carries what the commit's sources add (SeaDex's
// file listing as `sourceFiles`, the proof `rowProof` reads). At a commit without grabTarget.js only the old and probe arms run,
// so the old modal (its target and its judge) can be measured at its own commit; every row lists each arm's listed hashes
// (`listedHashes`, 12 hex) for a comparison across two runs.
//
// usage: node --import file:///<root>/scripts/shiru-node-hooks.mjs --experimental-default-type=module modal-vs-autograb-pools.mjs \
//   --root <root> --corpus <dir with probes/ or probe-<id>.json, and library-all.json> --ids <ids.json|a,b> --out <out.jsonl> \
//   [--scratch <new dir, --pool replayed>] [--pool recorded|replayed]
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { register } from 'node:module'

const argv = process.argv.slice(2)
const opt = (name, dflt = null) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : dflt }
const ROOT = path.resolve(opt('--root'))
const CORPUS = path.resolve(opt('--corpus'))
const OUT = path.resolve(opt('--out'))
const POOL = opt('--pool', 'recorded')
const SCRATCH = opt('--scratch') ? path.resolve(opt('--scratch')) : null
const idsArg = opt('--ids')
const ids = (fs.existsSync(idsArg) ? JSON.parse(fs.readFileSync(idsArg, 'utf8')) : idsArg.split(',')).map(Number).filter(n => n > 0)
function readProbe (id) {
  const gz = path.join(CORPUS, 'probes', `probe-${id}.json.gz`)
  if (fs.existsSync(gz)) return JSON.parse(gunzipSync(fs.readFileSync(gz)).toString('utf8'))
  return JSON.parse(fs.readFileSync(path.join(CORPUS, `probe-${id}.json`), 'utf8'))
}
if (!['recorded', 'replayed'].includes(POOL)) throw new Error('--pool recorded|replayed')
if (POOL === 'replayed' && (!SCRATCH || fs.existsSync(SCRATCH))) throw new Error('--pool replayed needs a new --scratch dir')
process.env.SHIRU_BENCHMARK_NETWORKING_STUB ??= '1'
const R = (p) => pathToFileURL(path.join(ROOT, p)).href

// ---- --pool replayed: reexec_fl.mjs's re-execution, as it sets it up (policy pin, answer store, evidence links).
let replayPool = null
if (POOL === 'replayed') {
  const PIN_NEEDLE = 'policySha256: strictAutograbPolicy().policySha256'
  register('data:text/javascript,' + encodeURIComponent(`
export async function load (url, context, next) {
  const r = await next(url, context)
  if (!url.endsWith('/.local/scripts/library-search-audit.mjs') || r.source == null) return r
  const text = typeof r.source === 'string' ? r.source : new TextDecoder().decode(r.source)
  const n = text.split(${JSON.stringify(PIN_NEEDLE)}).length - 1
  if (n !== 1) throw new Error('replay policy pin: expected one runtimeContext policySha256 line, found ' + n)
  return { ...r, source: text.replace(${JSON.stringify(PIN_NEEDLE)},
    'policySha256: (globalThis.__shiruReplayPolicySha256 || strictAutograbPolicy().policySha256)') }
}`))
  process.argv.push('--strict-replay-probes')
  const audit = await import(R('.local/scripts/library-search-audit.mjs'))
  const { probeEntryStrictAutograb, useStrictAnswerStore, setStrictRuntimeClock } = audit.strictReplaySelftestSeams
  const SR = await import(R('scripts/strict-replay.mjs'))
  const RS = await import(R('scripts/strict-response-store.mjs'))
  const BV = await import(R('common/modules/seasonal/grab/benchmarkVerifier.js'))
  const libAll = JSON.parse(fs.readFileSync(path.join(CORPUS, 'library-all.json'), 'utf8'))
  const byId = new Map(libAll.entries.map((e) => [Number(e.id), e]))
  const ledger = BV.listAliasOwnershipIndex(libAll.entries)
  const archive = RS.openResponseStoreArchive(path.join(CORPUS, 'responses'))
  const base = SR.createReplayAnswerStore(archive)
  const store = {
    ...base,
    lookup (key, lookupOpts) {
      const hit = base.lookup(key, lookupOpts)
      if (hit) return hit
      const entries = [...archive.entriesFor(key)].sort((a, b) => (a.fetchedAt > b.fetchedAt ? -1 : a.fetchedAt < b.fetchedAt ? 1 : 0))
      for (const entry of entries) {
        const bytes = archive.readBody(entry.bodySha256)
        if (bytes && bytes.byteLength === entry.byteLength) return { entry, bytes, from: 'run' }
      }
      return null
    }
  }
  const linkTree = (src, dst) => {
    if (!fs.existsSync(src)) return
    fs.mkdirSync(dst, { recursive: true })
    for (const it of fs.readdirSync(src, { withFileTypes: true })) {
      const a = path.join(src, it.name); const b = path.join(dst, it.name)
      if (it.isDirectory()) linkTree(a, b)
      else if (it.isFile() && !fs.existsSync(b)) { try { fs.linkSync(a, b) } catch { fs.copyFileSync(a, b) } }
    }
  }
  fs.mkdirSync(SCRATCH, { recursive: true })
  for (const d of ['evidence', 'selected-torrent-metadata', 'selected-torrent-metadata-index', 'selected-torrent-metadata-cache']) linkTree(path.join(CORPUS, d), path.join(SCRATCH, d))
  fs.copyFileSync(path.join(CORPUS, 'entries.jsonl'), path.join(SCRATCH, 'entries.jsonl'))
  const policyCache = new Map()
  const recordedPolicy = (row) => {
    const rel = row?.strictReplay?.runtimeCache?.relations?.artifactPath
    if (!rel) return null
    if (!policyCache.has(rel)) {
      let sha = null
      try { sha = JSON.parse(fs.readFileSync(path.join(CORPUS, rel), 'utf8'))?.source?.policySha256 || null } catch {}
      policyCache.set(rel, sha)
    }
    return policyCache.get(rel)
  }
  replayPool = async (row) => {
    if (!SR.strictRowReexecutable(row)) throw new Error('not_reexecutable')
    const entry = byId.get(Number(row.id))
    if (!entry) throw new Error('library_entry_missing')
    globalThis.__shiruReplayPolicySha256 = recordedPolicy(row)
    setStrictRuntimeClock(row.strictReplay.runtimeClock)
    store.beginRow(row)
    useStrictAnswerStore(store, null)
    const replayed = await probeEntryStrictAutograb(entry, { resolveMedia: (id) => byId.get(Number(id)) || null, aliasOwnership: ledger,
      progressDir: SCRATCH, runManifestFingerprint: row.runManifestFingerprint ?? null })
    store.takeMisses()
    const pool = replayed?.strictReplay?.cascade?.candidatePool
    if (!Array.isArray(pool)) throw new Error('replay_without_pool:' + String(replayed?.strictReplay?.cascade?.debug?.error || replayed?.status || '?').slice(0, 120))
    return pool
  }
}

const TN = await import(R('common/modules/seasonal/grab/titleNormalize.js'))
const SA = await import(R('common/modules/seasonal/grab/showAliases.js'))
const EM = await import(R('common/modules/seasonal/grab/episodeMapping.js'))
const MJ = await import(R('common/modules/seasonal/grab/modalJudge.js'))
const AO = await import(R('common/modules/seasonal/grab/aliasOwnership.js'))
const RES = await import(R('common/modules/seasonal/grab/resolve.js'))
const PK = await import(R('common/modules/seasonal/grab/pick.js'))
const FI = await import(R('common/modules/seasonal/grab/filters.js'))
const AP = await import(R('common/modules/anime/anitomyParse.js'))
const REL = await import(R('common/modules/seasonal/grab/relations.js'))
const CUR = await import(R('common/modules/seasonal/grab/curatedSize.js'))
const FT = await import(R('common/modules/seasonal/grab/fansubTier.js'))
const GT = fs.existsSync(path.join(ROOT, 'common/modules/seasonal/grab/grabTarget.js')) ? await import(R('common/modules/seasonal/grab/grabTarget.js')) : null
const { settings: globalSettings } = await import('@/modules/settings.js')

const lib = JSON.parse(fs.readFileSync(path.join(CORPUS, 'library-all.json'), 'utf8'))
// The export files AniList's `status` as `mediaStatus`; the app's media carry `status`.
const withStatus = (m) => (m && m.status == null && m.mediaStatus != null ? { ...m, status: m.mediaStatus } : m)
const mediaById = new Map(lib.entries.map((e) => [Number(e.id), withStatus(e)]))
const resolveMedia = (id) => mediaById.get(Number(id)) || null
const aliasOwnership = AO.listAliasOwnershipIndex(lib.entries)

// anime.js `lastAired` and workQueue.js `resolveLatestAired`, which load the renderer: the same reading, at the row's clock.
function lastAired (nodes, now) {
  return nodes?.filter(node => new Date(node.airingAt * 1000) < now)?.sort((a, b) => (b.airingAt - a.airingAt) || ((b.episode || 0) - (a.episode || 0)))?.shift()
}
function resolveLatestAired (media, now) {
  if (!media) return 0
  if (media.nextAiringEpisode?.episode != null) return Math.max(0, Number(media.nextAiringEpisode.episode) - 1)
  let aired = lastAired(media?.airingSchedule?.nodes, now)?.episode ?? 0
  if (!aired && media.status === 'FINISHED' && media.episodes) aired = media.episodes
  return aired || 0
}

// ---- torrentSearch.js at 9164647d, the modal's own builder (its lines 137-243), copied verbatim but for the async lookups,
// which come in as arguments, and `anidbEidFromMappings`, the same function inlined.
function handlerEpisodeMappings (options, episode) {
  const season = Number(options?.season)
  const absolute = Number(options?.absoluteEpisode)
  const row = {
    ...(Number.isFinite(season) && season > 0 ? { seasonNumber: season } : {}),
    ...(Number.isFinite(absolute) && absolute > 0 ? { absoluteEpisodeNumber: absolute } : {})
  }
  return Object.keys(row).length ? { episodes: { [episode]: row } } : null
}
function anidbEidFromMappings (mappings, episode) {
  const ep = Number(episode)
  if (!Number.isFinite(ep) || !mappings?.episodes) return null
  const row = mappings.episodes[ep] || mappings.episodes[String(ep)]
  const eid = row?.anidbEid ?? row?.anidb_eid
  return eid != null ? Number(eid) : null
}
function oldModalTarget (media, episode, mappings, extrasParentMappingsIn, settings, options = {}) {
  const perShow = settings.perShow?.[media.id] || {}
  const mappingTitles = TN.titlesFromAniMappings(mappings)
  const mediaTitles = [media.title?.romaji, media.title?.english, media.title?.userPreferred, ...(media.synonyms || [])].filter(Boolean)
  const { priorPartEpisodes, priorChainComplete } = EM.priorPartOffset(media, { titles: mediaTitles })
  const facts = EM.targetEpisodeFacts(media, mappings || handlerEpisodeMappings(options, episode), episode, {
    titles: mediaTitles, priorPartEpisodes, priorChainComplete
  })
  const seasonHint = facts.seasonHint || undefined
  const extrasParent = !seasonHint ? EM.extrasParentMedia(media) : null
  const extrasParentMappings = extrasParent?.id ? extrasParentMappingsIn : null
  const extrasParentSeasonHint = EM.resolveExtrasParentSeasonHint(media, extrasParentMappings) ?? undefined
  const absoluteEpisode = facts.absoluteEpisode ?? undefined
  const tvSlotEpisode = EM.resolveTvSlotEpisodeForTarget({ titles: mediaTitles, format: media.format, episodes: media.episodes }) ?? undefined
  const mappedEpisode = facts.mappedEpisode ?? undefined
  const absoluteEpisodePrior = facts.absoluteEpisodePrior ?? undefined
  const { searchPriority, matchTitles } = TN.collectTitleSources(media, perShow, { mappingTitles, localeTitleKeys: TN.localeTitleKeys(mappings) })
  const { titles, searchQueries } = TN.expandTitleVariants(matchTitles, {
    forSearch: searchPriority,
    seasonHint: SA.shouldSearchUntagged(media.id) ? undefined : (seasonHint || undefined)
  })
  const epRules = EM.pickEpisodeRules(perShow)
  return {
    anilistId: media.id,
    idMal: media.idMal,
    titles,
    searchQueries,
    progress: Math.max(0, episode - 1),
    nextEpisode: episode,
    latestAired: episode,
    behind: 0,
    preferredGroup: perShow.preferredGroup,
    groupScope: 'modal',
    enabled: perShow.enabled !== false,
    year: Number(media.startDate?.year) || Number(media.seasonYear) || undefined,
    duration: Number(media.duration) > 0 ? Number(media.duration) : undefined,
    format: media.format || undefined,
    episodes: Number(media.episodes) > 0 ? Number(media.episodes) : undefined,
    resolution: options.resolution || settings.resolution,
    cover: media.coverImage?.extraLarge || media.coverImage?.large || '',
    displayTitle: media.title?.userPreferred || media.title?.romaji || String(media.id),
    absoluteEpisode,
    absoluteEpisodePrior,
    chainEpisodes: facts.chainEpisodes ?? undefined,
    mappedEpisode,
    tvSlotEpisode,
    seasonHint: seasonHint || undefined,
    extrasParentSeasonHint,
    kitsuId: mappings?.mappings?.kitsu_id ?? undefined,
    imdbId: mappings?.mappings?.imdb_id || undefined,
    anidbAid: mappings?.mappings?.anidb_id != null ? Number(mappings.mappings.anidb_id) : undefined,
    anidbEid: anidbEidFromMappings(mappings, episode) ?? undefined,
    extrasParentAnidbAid: EM.extrasParentAnidbAid(media, mappings, extrasParentMappings) ?? undefined,
    episodeAirDate: facts.episodeAirDate ?? undefined,
    followingAirDate: facts.followingAirDate ?? undefined,
    startAirDate: facts.startAirDate ?? undefined,
    mappedSeason: facts.mappedSeason ?? undefined,
    sceneNumbering: facts.sceneNumbering ?? undefined,
    episodeTitles: facts.episodeTitles ?? EM.parentSpecialEpisodeTitles(media, mappings, extrasParentMappings, episode) ?? undefined,
    weeklyRelease: facts.weeklyRelease ?? undefined,
    nativeTitles: TN.nativeTitlesFor(media, mappings),
    mediaIsAdult: !!media.isAdult,
    mediaGenres: Array.isArray(media.genres) ? media.genres.slice() : undefined,
    ...epRules
  }
}

// ---- workQueue.js's context (AutoGrab) and torrentSearch.js's (the modal), as those two files pass them.
function autoTarget (media, episode, mappings, extrasParentMappingsIn, settings, now) {
  const perShow = settings.perShow?.[media.id] || {}
  const seasonHint = EM.resolveSeasonHint(media, mappings, episode)
  const extrasParent = !seasonHint ? EM.extrasParentMedia(media) : null
  return GT.buildGrabTarget(media, {
    episode, mappings, extrasParentMappings: extrasParent?.id ? extrasParentMappingsIn : null, perShow, settings,
    progress: Number(media.progress) || 0, latestAired: resolveLatestAired(media, now), displayTitle: media.title?.userPreferred,
    listStatus: media.listStatus || undefined, resolveMedia, seasonHint, aliasOwnership,
    preferredGroup: perShow.autoGrabGroup, groupScope: 'autograb'
  })
}
function newModalTarget (media, episode, mappings, extrasParentMappingsIn, settings, now, options = {}) {
  const perShow = settings.perShow?.[media.id] || {}
  const factMappings = mappings || handlerEpisodeMappings(options, episode)
  const seasonHint = EM.resolveSeasonHint(media, factMappings, episode)
  const extrasParent = !seasonHint ? EM.extrasParentMedia(media) : null
  return GT.buildGrabTarget(media, {
    episode, mappings, factMappings, extrasParentMappings: extrasParent?.id ? extrasParentMappingsIn : null, perShow, settings,
    progress: Math.max(0, episode - 1), latestAired: Math.max(resolveLatestAired(media, now), episode), displayTitle: media.title?.userPreferred,
    listStatus: media.listStatus || undefined, resolveMedia, seasonHint, aliasOwnership,
    preferredGroup: perShow.preferredGroup, groupScope: 'modal', resolution: options.resolution || settings.resolution
  })
}

// Why one arm left out an item another listed (diagnostic only: modalJudge's per-item steps, in its order).
async function whyNot (item, target, settings) {
  try {
    const parsed = AP.applyIndexerMetadata(await AP.parseReleaseTitle(item.title), item)
    const resolved = await RES.resolveReleaseToTarget(parsed, target, { seadex: !!(item.seadex || item.seadexBest || item.host === 'seadex'), host: item.host,
      episodeAddressed: item.episodeAddressed, releaseTitle: item.title, pubDate: item.pubDate })
    const contradiction = resolved.ok ? PK.listingContradiction(item, target) : null
    // The judge's proof outside the name, where the commit has it (`rowProof`).
    const proof = (!resolved.ok || contradiction) && PK.rowProof ? PK.rowProof(item, target) : null
    if (!proof && !resolved.ok) return `resolve:${resolved.reason || 'no_match'}`
    if (!proof && contradiction) return `listing:${contradiction}`
    const episode = proof ? Number(target.nextEpisode) || 1 : resolved.episode
    const verdict = FI.acceptCandidate(item, { ...parsed, episodeNumber: episode }, FI.rankingTarget(target),
      { ...FI.rankingSettings(settings), allowUntrustedDownloads: true }, { episodeResolved: true })
    return verdict.ok ? `ok ep=${episode}${proof ? ` proof=${proof}` : ''}` : `accept:${verdict.reason}`
  } catch (e) { return 'error:' + String(e?.message || e).slice(0, 80) }
}

const TARGET_KEYS = ['latestAired', 'episodes', 'seasonHint', 'absoluteEpisode', 'mappedEpisode', 'tvSlotEpisode', 'airing', 'aliasOwners', 'rawSearchTitles', 'relatedTitles', 'sequelChain']
const brief = (t) => t && Object.fromEntries(TARGET_KEYS.map((k) => [k, Array.isArray(t[k]) ? t[k].length : (t[k] ?? null)]))

const out = fs.createWriteStream(OUT, { flags: 'wx' })
let n = 0
try {
  for (const id of ids) {
    const t0 = Date.now()
    const rec = { id }
    try {
      const row = readProbe(id)
      const snap = row.targetSnapshot || {}
      const ev = snap.targetEvidence || {}
      const media = withStatus(ev.media || mediaById.get(id))
      const episode = Number(row.episode) || 1
      const now = new Date(Number(row.strictReplay?.runtimeClock?.airingEvaluatedAt) || Date.now())
      const pool = replayPool ? await replayPool(row) : (row.strictReplay?.cascade?.candidatePool || [])
      rec.title = row.title; rec.format = row.format; rec.pool = pool.length
      rec.recordedStatus = row.status ?? null
      const fin = row.productionSelection?.deliverySelection?.finalAttemptIndex
      const att = row.productionSelection?.deliverySelection?.attempts?.[fin]
      rec.delivered = att?.decision === 'accepted' ? String(att.selected?.infoHash || '').toLowerCase() : null
      const mappings = ev.aniZipMapping ? EM.aniListKeyedMappings(media, ev.aniZipMapping) : null
      const parentMappings = ev.parentAniZipMapping || null
      const settings = row.benchmarkPolicy.settings
      const probe = structuredClone({ ...snap, targetEvidence: undefined })
      for (const m of row.strictReplay?.targetMutations || []) if (m.field === 'anidbAid') probe.anidbAid = m.after
      const targets = {
        ...(GT ? { auto: autoTarget(media, episode, mappings, parentMappings, settings, now) } : {}),
        old: oldModalTarget(media, episode, mappings, parentMappings, settings),
        ...(GT ? { new: newModalTarget(media, episode, mappings, parentMappings, settings, now) } : {}),
        probe
      }
      if (!GT) rec.noBuilder = true
      rec.targets = Object.fromEntries(Object.entries(targets).map(([k, t]) => [k, brief(t)]))
      // Shows where the per-group fansub follow-up can ask nyaa (the affected ids of a discovery change).
      rec.knownFansubGroups = FT.fansubGroupsForShow([targets.probe.displayTitle, ...(targets.probe.titles || [])]).length
      const rel = row.strictReplay?.runtimeCache?.relations
      REL.resetRelationsCacheForTest(); CUR.resetCuratedSizeCacheForTest()
      if (rel?.artifactPath && fs.existsSync(path.join(CORPUS, rel.artifactPath))) REL.installRelationsSnapshotForReplay(JSON.parse(fs.readFileSync(path.join(CORPUS, rel.artifactPath), 'utf8')).snapshot)
      if (row.strictReplay?.runtimeCache?.curatedSize?.snapshot) CUR.installCuratedSizeCacheSnapshotForReplay(row.strictReplay.runtimeCache.curatedSize.snapshot)
      const prior = globalSettings.value
      globalSettings.value = structuredClone(row.benchmarkPolicy.globalSettings)
      const listed = {}
      const top = {}
      try {
        for (const [arm, target] of Object.entries(targets)) {
          const rows = await MJ.judgeModalResults(structuredClone(pool), target, settings, { usenetOn: false })
          const matches = rows.filter((r) => !r.possibleMatch)
          listed[arm] = new Set(matches.map((r) => String(r.hash || '').toLowerCase()))
          ;(rec.foldHashes ||= {})[arm] = rows.filter((r) => r.possibleMatch).map((r) => String(r.hash || '').toLowerCase().slice(0, 12)).sort()
          top[arm] = matches[0] ? String(matches[0].hash || '').toLowerCase() : null
        }
        rec.listed = Object.fromEntries(Object.entries(listed).map(([k, s]) => [k, s.size]))
        rec.listedHashes = Object.fromEntries(Object.entries(listed).map(([k, s]) => [k, [...s].map((h) => h.slice(0, 12)).sort()]))
        rec.top = top
        rec.deliveredListed = rec.delivered ? Object.fromEntries(Object.entries(listed).map(([k, s]) => [k, s.has(rec.delivered)])) : null
        const arms = Object.keys(targets)
        const diff = []
        for (const item of pool) {
          const h = String(item.infoHash || '').toLowerCase()
          const marks = Object.fromEntries(arms.map((a) => [a, listed[a].has(h)]))
          const vals = Object.values(marks)
          if (vals.every(Boolean) || !vals.some(Boolean)) continue
          const d = { hash: h, title: item.title, size: item.size, seeders: item.seeders, ...marks, why: {} }
          for (const a of arms) if (!marks[a]) d.why[a] = await whyNot(item, targets[a], settings)
          diff.push(d)
        }
        rec.diff = diff
      } finally {
        globalSettings.value = prior
        REL.resetRelationsCacheForTest(); CUR.resetCuratedSizeCacheForTest()
      }
    } catch (e) { rec.error = String(e?.stack || e).slice(0, 500) }
    rec.ms = Date.now() - t0
    out.write(JSON.stringify(rec) + '\n')
    n++
    console.log(`MC ${id} ${rec.error ? 'error=' + rec.error.split('\n')[0] : `pool=${rec.pool} listed=${JSON.stringify(rec.listed)} diff=${rec.diff?.length}`} ${rec.ms}ms`)
  }
} finally {
  await new Promise((res) => out.end(res))
}
console.log(`MC done ${n} rows`)
