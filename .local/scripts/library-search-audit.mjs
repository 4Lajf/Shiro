/**
 * Library TV torrent-search audit probe harness.
 *
 * Evidence tool for the agentic fix loop (plan: library_search_audit).
 * Diagnosis and code changes stay agent-owned — this script only probes.
 *
 * Uses the same parseReleaseTitle / anitomyscript path as the Electron app.
 * Node needs the anitomyscript register hook (WASM ESM glue expects require):
 *
 * Usage (from repo root):
 *   node --import ./scripts/shiru-node-hooks.mjs ./.local/scripts/library-search-audit.mjs --export
 *   node --import ./scripts/shiru-node-hooks.mjs ./.local/scripts/library-search-audit.mjs --export-years 2020-now
 *   node --import ./scripts/shiru-node-hooks.mjs ./.local/scripts/library-search-audit.mjs --export-years 2020-now --non-tv --probe-all
 *   node --import ./scripts/shiru-node-hooks.mjs ./.local/scripts/library-search-audit.mjs --export-years 2020-now --non-tv --include-music --probe-all
 *   node --import ./scripts/shiru-node-hooks.mjs ./.local/scripts/library-search-audit.mjs --reset --probe-all
 *   node --import ./scripts/shiru-node-hooks.mjs ./.local/scripts/library-search-audit.mjs --probe-next
 *   node --import ./scripts/shiru-node-hooks.mjs ./.local/scripts/library-search-audit.mjs --probe-id 154745
 *   node --import ./scripts/shiru-node-hooks.mjs ./.local/scripts/library-search-audit.mjs --status
 *
 * Named ripper check: when Erai-raws / SubsPlease / HorribleSubs are missing from
 * production accepts, the probe searches Nyaa for them by name. A hit is
 * `ripper_coverage_gap`; silence means that group probably never released the show.
 *
 * Auth: AL_TOKEN / ANILIST_TOKEN env, or downloads/library-search-audit/.al-token
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { classifyProbeGates } from './probe-gates.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// Node polyfills for grab modules that touch browser globals
if (typeof globalThis.localStorage === 'undefined') {
  const store = new Map()
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(String(k), String(v)) },
    removeItem: (k) => { store.delete(String(k)) },
    clear: () => store.clear()
  }
}

if (!process.env.SHIRU_ANITOMYSCRIPT_URL) {
  console.error('Missing anitomyscript Node hook. Re-run with:')
  console.error('  node --import ./scripts/register-anitomyscript.mjs --experimental-default-type=module scripts/library-search-audit.mjs …')
  process.exit(1)
}

const {
  collectTitleSources,
  expandTitleVariants,
  titlesFromAniMappings,
  stripSeasonWords,
  seasonOrdinalLabel,
  isLatinSearchable,
  foldAlnum,
  isCompoundSuffixStem,
  releaseSeasonFromTitle,
  releaseSeasonSpan,
  numberBelongsToTitle,
  localeTitleKeys,
  installmentNumberFromTitles,
  nativeTitlesFor,
  parentSearchStems
} = await import('../../common/modules/seasonal/grab/titleNormalize.js')
const { shouldSearchUntagged } = await import('../../common/modules/seasonal/grab/showAliases.js')
const {
  buildBaselineOrSearchSpecs,
  buildBaselineOrQuery,
  buildLanguageFallbackQueries,
  createBaselineTitles,
  anchoredEpisodePhrases,
  chunkPhraseQueries,
  pickTitlesForOr,
  rawTitlesFromTarget,
  needsYearDisambiguation
} = await import('../../common/modules/seasonal/grab/baselineOrSearch.js')
// Refuse to run in an environment that returns empty instead of failing — see
// harness-selfcheck.mjs. A probe that starts is one whose environment is sound.
const { assertHarnessReady } = await import('./harness-selfcheck.mjs')
await assertHarnessReady()

const { absoluteFromMappings, extrasParentMedia, mappedEpisodeFromMappings, allowedSearchEpisodes, resolveAbsoluteEpisodeForTarget, resolveExtrasParentSeasonHint, resolveSeasonHint, resolveTvSlotEpisodeForTarget, priorPartOffset } = await import('../../common/modules/seasonal/grab/episodeMapping.js')
const { explicitEpisodeFromTitle } = await import('../../common/modules/anime/episodeFromName.js')
const { resolveReleaseToTarget } = await import('../../common/modules/seasonal/grab/resolve.js')
const { parseEpisodeField } = await import('../../common/modules/seasonal/grab/episodeField.js')
// Size and upload date are real terms in the shipped score (`sizeEfficiency: 14`,
// `freshness: 5`), and nyaa supplies both on every row. The ledger used to drop them, so
// anything replaying it — the benchmark browser, any offline re-rank — scored every
// candidate 0 for size and 0 for freshness and could not reproduce the app's own order.
const { sizeToBytes } = await import('../../common/modules/seasonal/grab/rankCandidates.js')
const { episodesCovered } = await import('../../common/modules/seasonal/grab/sortEngine.js')
const { acceptCandidate, rankingSettings, rankingTarget } = await import('../../common/modules/seasonal/grab/filters.js')
const { confirmOfficialUpload } = await import('../../common/modules/seasonal/grab/officialUpload.js')
const { parseReleaseTitle } = await import('../../common/modules/anime/anitomyParse.js')
const { flattenUserLists } = await import('../../common/modules/library/lists.js')
const { parseNyaaHtml, nyaaHtmlUrl } = await import('../../electron/src/main/seasonal/nyaaHtmlParse.js')
const { torrentioUrl, mapTorrentioStream } = await import('../../electron/src/main/seasonal/torrentioParse.js')
const { tokyoToshoUrl, parseTokyoToshoFeed } = await import('../../electron/src/main/seasonal/tokyotoshoParse.js')
const { animetoshoRows, mapAnimetoshoRow, archiveWorthAsking } = await import('../../electron/src/main/seasonal/animetoshoParse.js')
const { precisionViolations } = await import('./precision-rules.mjs')
const {
  BENCHMARK_FILE_VERIFIER_VERSION,
  BENCHMARK_TORRENT_EVIDENCE_VERSION,
  BENCHMARK_VERIFIER_VERSION,
  verifyBenchmarkAccepts,
  verifyBenchmarkCandidate,
  verifyBenchmarkTorrentManifest
} = await import('../../common/modules/seasonal/grab/benchmarkVerifier.js')
const {
  deliveryFileIndexHintsForCandidate,
  seasonalManifestDeliverySelection
} = await import('../../common/modules/seasonal/grab/deliveryPlan.js')
const { default: parseTorrent } = await import('parse-torrent')
const { pickAcceptableRelease } = await import('../../common/modules/seasonal/grab/pick.js')
const { mergeByHash: mergeHostRows } = await import('../../common/modules/seasonal/grab/mergeByHash.js')
const { DEFAULT_SEASONAL } = await import('../../common/modules/seasonal/defaults.js')
const { mapTsukihimeTorrent } = await import('../../electron/src/main/seasonal/tsukihimeParse.js')
const { markEpisodeAddressed, tsukihimeRequestLadder } = await import('../../common/modules/seasonal/grab/cascadeSearch.js')
const { classifyNsfwMode } = await import('../../common/modules/seasonal/grab/nsfwHosts.js')
const { detectReleaseLanguage, releaseLanguageLabel } = await import('../../common/modules/anime/releaseLanguage.js')
const { foldGroup, foldGroupFamily } = await import('../../common/modules/seasonal/grab/groupFold.js')
const { isHttpTorrentMetadataUrl } = await import('../../common/modules/seasonal/grab/torrentId.js')

/**
 * Simulcast rippers the harness verifies by name when they are absent from production
 * accepts. Era windows match when each group actually released: Erai from ~2016,
 * HorribleSubs until it shut down (Oct 2020), SubsPlease from then on. Overlap in 2020
 * is intentional — both shipped that year.
 *
 * Searching them by name is the only way to tell "our queries never reached a release
 * that exists" from "this group never did the show". The group-agnostic reference probe
 * cannot answer that: it finds *some* fansub, not these three specifically.
 */
const RIPPER_PRESENCE_GROUPS = [
  { name: 'Erai-raws', minYear: 2016, maxYear: null },
  { name: 'HorribleSubs', minYear: null, maxYear: 2020 },
  { name: 'SubsPlease', minYear: 2020, maxYear: null }
]

const ROOT = path.resolve(__dirname, '..')
const REPOSITORY_ROOT = path.resolve(ROOT, '..')
const DEFAULT_PROGRESS = path.join(ROOT, 'downloads', 'library-search-audit')
const SEED_ID = 154745 // Kanojo Okarishimasu 3rd Season
/** Per-host fetch deadline for the harness — the counterpart to production withHostTimeout. */
const HOST_FETCH_TIMEOUT_MS = 8000
/**
 * Deliberately generous, and above Torrentio's observed ~20s. The point of the deadline
 * is to bound a hang, not to enforce the app's latency budget — the app has its own 5s
 * cap and will time out where the audit succeeds, but an audit that skips a working host
 * understates coverage, which is the one error mode it exists to prevent. The breaker,
 * not the clock, is what stops us paying this repeatedly.
 */
const TORRENTIO_TIMEOUT_MS = 25000
const GAP_MS = 500
const UA = 'Shiru-Library-Search-Audit/1.0'
// A selected torrent is fetched once for its immutable `info` dictionary. This is not a
// swarm download and never reads media bytes; it lets the benchmark prove the files the
// client would select instead of inferring them from an index headline.
const TORRENT_MANIFEST_TIMEOUT_MS = 8000
const TORRENT_MANIFEST_MAX_BYTES = 12 * 1024 * 1024
const TORRENT_MANIFEST_GAP_MS = 250
// AutoGrab gives a magnet 20 seconds to appear in the background client.  Use that
// same ceiling only after HTTP metadata paths have failed, so the benchmark measures
// the delivery path the app actually takes without turning every tracker row into a
// long swarm crawl.
const TORRENT_MANIFEST_MAGNET_TIMEOUT_MS = 20_000
const TORRENT_MANIFEST_MAGNET_MAX_CONNS = 20
const TORRENT_MANIFEST_CACHE_VERSION = 1
const TORRENT_MANIFEST_CACHE_FILE = 'selected-torrent-metadata-cache.json'
/** @type {Map<string, Promise<any>>} */
const selectedTorrentManifestFetches = new Map()
/** @type {Map<string, Promise<any>>} */
const selectedTorrentIndexLookups = new Map()
/** @type {Map<string, Promise<any>>} */
const selectedTorrentMagnetMetadataFetches = new Map()
/** @type {Map<string, { version: number, entries: Record<string, any> }>} */
const selectedTorrentPersistentCaches = new Map()
let nextTorrentMetadataRequestAt = 0
let queuedMagnetMetadata = Promise.resolve()
/** AniList anime formats other than TV (MUSIC excluded unless `--include-music`). */
const NON_TV_FORMATS = ['TV_SHORT', 'MOVIE', 'SPECIAL', 'OVA', 'ONA']
/** Mirrors `cascadeSearch.js` — formats worth re-asking sukebei about on an empty result. */
const SUKEBEI_ESCALATION_FORMATS = new Set(['OVA', 'ONA', 'SPECIAL', 'MOVIE'])
const SUKEBEI_ESCALATION_MAX_QUERIES = 2
const MAX_PARENT_STEM_QUERIES = 2

/** AniList start/season years for short-title disambiguation when library export omits them. */
const SHORT_TITLE_YEARS_PATH = path.join(ROOT, 'downloads', 'cyndninja-coverage', 'short-title-years.json')
const SHORT_TITLE_YEARS_RELATIVE_PATH = path.relative(REPOSITORY_ROOT, SHORT_TITLE_YEARS_PATH).replace(/\\/g, '/')

/**
 * The short-title table is an ignored local artifact, so Git cannot tell a benchmark that it
 * changed. Read its bytes together with the values the harness consults; target evidence keeps
 * the exact id/value plus this byte hash, while corpus provenance re-reads it before and after
 * every probe.
 */
function readShortTitleYearsSnapshot () {
  if (!fs.existsSync(SHORT_TITLE_YEARS_PATH)) {
    return {
      values: {},
      source: { path: SHORT_TITLE_YEARS_RELATIVE_PATH, present: false, sha256: null }
    }
  }
  const bytes = fs.readFileSync(SHORT_TITLE_YEARS_PATH)
  const values = JSON.parse(bytes.toString('utf8'))
  if (!values || typeof values !== 'object' || Array.isArray(values)) {
    throw new Error(`short-title year table is not an object: ${SHORT_TITLE_YEARS_PATH}`)
  }
  return {
    values,
    source: {
      path: SHORT_TITLE_YEARS_RELATIVE_PATH,
      present: true,
      sha256: createHash('sha256').update(bytes).digest('hex')
    }
  }
}

const INITIAL_SHORT_TITLE_YEARS = readShortTitleYearsSnapshot()
/** @type {Record<string, number>} */
const SHORT_TITLE_YEARS = INITIAL_SHORT_TITLE_YEARS.values
const SHORT_TITLE_YEARS_SOURCE = INITIAL_SHORT_TITLE_YEARS.source

const DEFAULT_SETTINGS = {
  ...DEFAULT_SEASONAL,
  enabled: true,
  autoGrab: true,
  // Library / context-menu grab of a catalogue show: untrusted allowed, size still the
  // shipped default. Spreading DEFAULT_SEASONAL is how a settings change (autoGrabSize,
  // sort engine, groups) reaches the pick without this object drifting again.
  allowUntrustedDownloads: true,
  listStatuses: ['CURRENT'],
  // Coverage measures findability when the user allows adult/hentai — matches
  // production cascade with adult:hentai, not the blocked-adult empty case.
  adult: 'hentai'
}

// Discovery still uses relaxed accept. The production picker honours DEFAULT_SEASONAL
// (autoGrabSize, sort engine, groups) plus the overlays above, so a settings change
// reaches AutoGrab without this object drifting again.
const BENCHMARK_SCOPE = 'episode_one_modal_discovery_relaxed'
const TARGET_BUILDER_VERSION = 'audit-target-v4'
// A target snapshot is an oracle input, not merely a convenient copy of the picker target.
// Keep the public source facts that produced its season/episode values beside it so the report
// can replay those derivations without asking mutable AniList or ani.zip services again.
const TARGET_EVIDENCE_VERSION = 'benchmark-target-evidence-v2'


function parseArgs (argv) {
  const out = {
    export: false,
    /** @type {string} raw `2020-now` / `2020-2026` / `2020` (→ now) */
    exportYears: '',
    probeNext: false,
    probeId: null,
    probeBatch: 0,
    probeAll: false,
    reset: false,
    status: false,
    library: path.join(DEFAULT_PROGRESS, 'library-tv.json'),
    progress: DEFAULT_PROGRESS,
    dry: false,
    user: '',
    allFormats: false,
    /** Year-export: MOVIE/OVA/ONA/SPECIAL/TV_SHORT (excludes TV; MUSIC only with --include-music). */
    nonTv: false,
    /** Include AniList MUSIC format in year / all-format exports. */
    includeMusic: false,
    probeIds: '',
    metadataResolverSelftest: false
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--export') out.export = true
    else if (a === '--export-years') out.exportYears = String(argv[++i] || '').trim()
    else if (a === '--probe-next') out.probeNext = true
    else if (a === '--probe-all') out.probeAll = true
    else if (a === '--reset') out.reset = true
    else if (a === '--status') out.status = true
    else if (a === '--dry') out.dry = true
    else if (a === '--metadata-resolver-selftest') out.metadataResolverSelftest = true
    else if (a === '--user') out.user = String(argv[++i] || '').trim()
    else if (a === '--all-formats') out.allFormats = true
    else if (a === '--non-tv') out.nonTv = true
    else if (a === '--include-music') out.includeMusic = true
    else if (a === '--probe-ids') out.probeIds = String(argv[++i] || '').trim()
    else if (a === '--probe-id') out.probeId = Number(argv[++i])
    else if (a === '--probe-batch') out.probeBatch = Math.max(1, Number(argv[++i]) || 1)
    else if (a === '--library') out.library = path.resolve(argv[++i])
    else if (a === '--progress') out.progress = path.resolve(argv[++i])
  }
  return out
}

/**
 * @param {{ allFormats?: boolean, nonTv?: boolean, includeMusic?: boolean }} opts
 * @returns {'tv' | 'non-tv' | 'non-tv-music' | 'all' | 'all-music'}
 */
function yearFormatMode (opts) {
  if (opts.allFormats) return opts.includeMusic ? 'all-music' : 'all'
  if (opts.nonTv) return opts.includeMusic ? 'non-tv-music' : 'non-tv'
  return 'tv'
}

/**
 * @param {string} raw
 * @returns {{ start: number, end: number }}
 */
function parseYearRange (raw) {
  const s = String(raw || '').trim().toLowerCase()
  const nowY = new Date().getFullYear()
  let m = s.match(/^(\d{4})\s*-\s*(now|\d{4})$/)
  if (m) {
    const start = Number(m[1])
    const end = m[2] === 'now' ? nowY : Number(m[2])
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
      throw new Error(`Bad --export-years ${raw}; expected start ≤ end`)
    }
    return { start, end }
  }
  m = s.match(/^(\d{4})$/)
  if (m) return { start: Number(m[1]), end: nowY }
  throw new Error(`Bad --export-years ${raw}; use 2020-now, 2020-2026, or 2020`)
}

function sleep (ms) {
  return new Promise((r) => setTimeout(r, ms))
}

function readToken () {
  const env = process.env.AL_TOKEN || process.env.ANILIST_TOKEN
  if (env) return env.trim()
  const p = path.join(DEFAULT_PROGRESS, '.al-token')
  if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8').trim()
  throw new Error('No AL_TOKEN / ANILIST_TOKEN / .al-token found')
}

const { anilistGraphql } = await import('./anilist-auth.mjs')

async function alGraphql (token, query, variables = {}) {
  return anilistGraphql(query, variables, { token })
}

const MEDIA_FIELDS = `
id
idMal
title { romaji english native userPreferred }
synonyms
format
status
episodes
duration
trailer { id site }
externalLinks { site type url }
isAdult
genres
coverImage { extraLarge large medium }
mediaListEntry { progress status score updatedAt }
nextAiringEpisode { episode timeUntilAiring }
seasonYear
startDate { year month day }
relations { edges { relationType(version:2) node {
  id format episodes seasonYear startDate { year month day }
  title { romaji english native userPreferred }
  synonyms
} } }
`

async function exportLibrary (token, outPath, opts = {}) {
  const userName = String(opts.user || '').trim()
  let userId = null
  let name = userName
  if (userName) {
    // Someone else's public list, so coverage can be checked against a library that was
    // not the one every rule in this session was tuned against.
    const who = await alGraphql(token, `query ($name: String) { User(name: $name) { id name } }`, { name: userName })
    userId = who.data?.User?.id
    name = who.data?.User?.name || userName
    if (!userId) throw new Error(`AniList user not found or list is private: ${userName}`)
  } else {
    const viewer = await alGraphql(token, `query { Viewer { id name } }`)
    userId = viewer.data.Viewer.id
    name = viewer.data.Viewer.name
  }
  console.log(`User ${name} (${userId}) - ${opts.allFormats ? 'all formats (incl. MUSIC)' : 'TV only'}`)

  const res = await alGraphql(token, `
    query ($id: Int) {
      MediaListCollection(userId: $id, type: ANIME, sort: UPDATED_TIME_DESC, forceSingleCompletedList: true) {
        lists {
          status
          entries {
            progress
            status
            score
            media { ${MEDIA_FIELDS} }
          }
        }
      }
    }
  `, { id: userId })

  const buckets = flattenUserLists(res)
  /** @type {Map<number, any>} */
  const byId = new Map()
  const statusOrder = ['CURRENT', 'REPEATING', 'PAUSED', 'COMPLETED', 'PLANNING', 'DROPPED']
  for (const status of statusOrder) {
    for (const media of buckets[status] || []) {
      if (!media?.id) continue
      if (!opts.allFormats && media.format !== 'TV') continue
      if (byId.has(media.id)) continue
      const progress = Number(media.mediaListEntry?.progress) || 0
      const listStatus = media.mediaListEntry?.status || status
      byId.set(media.id, {
        id: media.id,
        idMal: media.idMal ?? null,
        format: media.format,
        // AniList *release* status — distinct from the user's list status. NOT_YET_RELEASED
        // and CANCELLED entries cannot have a torrent; probing them is noise.
        mediaStatus: media.status || null,
        listStatus,
        progress,
        episodes: media.episodes ?? null,
        duration: media.duration ?? null,
        trailer: media.trailer || null,
        externalLinks: Array.isArray(media.externalLinks) ? media.externalLinks : [],
        title: media.title || {},
        synonyms: media.synonyms || [],
        isAdult: !!media.isAdult,
        genres: media.genres || [],
        coverImage: media.coverImage || null,
        nextAiringEpisode: media.nextAiringEpisode || null,
        relations: media.relations || null
      })
    }
  }

  const entries = [...byId.values()]
  entries.sort((a, b) => {
    if (a.id === SEED_ID) return -1
    if (b.id === SEED_ID) return 1
    const ai = statusOrder.indexOf(a.listStatus)
    const bi = statusOrder.indexOf(b.listStatus)
    if (ai !== bi) return ai - bi
    const ta = a.title?.romaji || a.title?.english || ''
    const tb = b.title?.romaji || b.title?.english || ''
    return ta.localeCompare(tb)
  })

  const payload = {
    exportedAt: new Date().toISOString(),
    viewer: { id: userId, name },
    seedId: SEED_ID,
    statuses: statusOrder,
    format: opts.allFormats ? 'ALL' : 'TV',
    count: entries.length,
    entries
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2))
  console.log(`Wrote ${entries.length} entries → ${outPath}`)
  return payload
}

/**
 * Export every AniList anime whose startDate falls in [startYear, endYear] (inclusive).
 * Same entry shape as exportLibrary so --probe-all / --status work unchanged.
 *
 * @param {string} token
 * @param {string} outPath
 * @param {{ startYear: number, endYear: number, allFormats?: boolean, nonTv?: boolean, includeMusic?: boolean }} opts
 */
async function exportYearRange (token, outPath, opts) {
  const startYear = Number(opts.startYear)
  const endYear = Number(opts.endYear)
  // FuzzyDateInt YYYYMMDD — greater than Dec 31 of the prior year; less than Jan 1 of end+1.
  const startDateGreater = (startYear - 1) * 10000 + 1231
  const startDateLesser = (endYear + 1) * 10000
  const mode = yearFormatMode(opts)
  const includeMusic = mode === 'non-tv-music' || mode === 'all-music'
  const formatIn = (mode === 'all' || mode === 'all-music')
    ? null
    : (mode === 'non-tv' || mode === 'non-tv-music')
      ? (includeMusic ? [...NON_TV_FORMATS, 'MUSIC'] : NON_TV_FORMATS)
      : ['TV']
  const formatLabel = mode === 'all-music'
    ? 'all formats (incl. MUSIC)'
    : mode === 'all'
      ? 'all formats except MUSIC'
      : mode === 'non-tv-music'
        ? `non-TV+MUSIC (${[...NON_TV_FORMATS, 'MUSIC'].join(', ')})`
        : mode === 'non-tv'
          ? `non-TV (${NON_TV_FORMATS.join(', ')})`
          : 'TV only'
  console.log(
    `Year range ${startYear}–${endYear} (${formatLabel})` +
    ` · startDate > ${startDateGreater} · startDate < ${startDateLesser}`
  )

  /** @type {Map<number, any>} */
  const byId = new Map()
  let page = 1
  let hasNext = true
  while (hasNext) {
    const variables = {
      page,
      perPage: 50,
      startGreater: startDateGreater,
      startLesser: startDateLesser,
      ...(formatIn ? { formatIn } : {})
    }
    // AniList rejects format_in + format_not together when MUSIC is already in format_in.
    const excludeMusicClause = includeMusic || formatIn?.includes('MUSIC') ? '' : 'format_not: MUSIC'
    const query = formatIn
      ? `
      query ($page: Int, $perPage: Int, $startGreater: FuzzyDateInt, $startLesser: FuzzyDateInt, $formatIn: [MediaFormat]) {
        Page(page: $page, perPage: $perPage) {
          pageInfo { hasNextPage currentPage lastPage total }
          media(
            type: ANIME
            startDate_greater: $startGreater
            startDate_lesser: $startLesser
            format_in: $formatIn
            ${excludeMusicClause}
            sort: START_DATE
          ) { ${MEDIA_FIELDS} }
        }
      }`
      : `
      query ($page: Int, $perPage: Int, $startGreater: FuzzyDateInt, $startLesser: FuzzyDateInt) {
        Page(page: $page, perPage: $perPage) {
          pageInfo { hasNextPage currentPage lastPage total }
          media(
            type: ANIME
            startDate_greater: $startGreater
            startDate_lesser: $startLesser
            ${excludeMusicClause}
            sort: START_DATE
          ) { ${MEDIA_FIELDS} }
        }
      }`
    const res = await alGraphql(token, query, variables)
    const pageData = res.data?.Page
    const media = pageData?.media || []
    for (const m of media) {
      if (!m?.id || byId.has(m.id)) continue
      byId.set(m.id, {
        id: m.id,
        idMal: m.idMal ?? null,
        format: m.format,
        mediaStatus: m.status || null,
        listStatus: 'YEAR_EXPORT',
        progress: 0,
        episodes: m.episodes ?? null,
        duration: m.duration ?? null,
        trailer: m.trailer || null,
        externalLinks: Array.isArray(m.externalLinks) ? m.externalLinks : [],
        title: m.title || {},
        synonyms: m.synonyms || [],
        isAdult: !!m.isAdult,
        genres: m.genres || [],
        coverImage: m.coverImage || null,
        nextAiringEpisode: m.nextAiringEpisode || null,
        seasonYear: m.seasonYear ?? m.startDate?.year ?? null,
        startDate: m.startDate || null,
        relations: m.relations || null
      })
    }
    hasNext = !!pageData?.pageInfo?.hasNextPage
    const total = pageData?.pageInfo?.total
    console.log(
      `  page ${page}${total != null ? `/${Math.ceil(total / 50)}` : ''}` +
      ` · +${media.length} · unique=${byId.size}${total != null ? ` · anilistTotal≈${total}` : ''}`
    )
    page++
    if (hasNext) await sleep(1500)
  }

  const entries = [...byId.values()]
  entries.sort((a, b) => {
    const ya = a.seasonYear || a.startDate?.year || 0
    const yb = b.seasonYear || b.startDate?.year || 0
    if (ya !== yb) return ya - yb
    const ta = a.title?.romaji || a.title?.english || ''
    const tb = b.title?.romaji || b.title?.english || ''
    return ta.localeCompare(tb)
  })

  const payload = {
    exportedAt: new Date().toISOString(),
    viewer: null,
    yearRange: { start: startYear, end: endYear },
    seedId: SEED_ID,
    statuses: ['YEAR_EXPORT'],
    format: mode === 'all-music'
      ? 'ALL'
      : mode === 'all'
        ? 'ALL_EXCEPT_MUSIC'
        : mode === 'non-tv-music'
          ? 'NON_TV_MUSIC'
          : mode === 'non-tv'
            ? 'NON_TV'
            : 'TV',
    formats: formatIn,
    count: entries.length,
    entries
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2))
  console.log(`Wrote ${entries.length} entries → ${outPath}`)
  return payload
}

/** Copy of electron nyaa parseNyaaRssXml — pure, no Electron. */
function parseNyaaRssXml (xml, meta = {}) {
  if (!xml || typeof xml !== 'string') return []
  const host = meta.host || 'nyaa'
  const items = []
  const itemRe = /<item>([\s\S]*?)<\/item>/gi
  let m
  while ((m = itemRe.exec(xml)) !== null) {
    const block = m[1]
    const tag = (name) => {
      const re = new RegExp(`<${name}[^>]*>(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([^<]*))<\\/${name}>`, 'i')
      const hit = re.exec(block)
      return (hit?.[1] ?? hit?.[2] ?? '').trim()
    }
    const title = tag('title')
    if (!title) continue
    const infoHash = tag('nyaa:infoHash') || ''
    const torrentLink = tag('link')
    items.push({
      title,
      link: torrentLink || (infoHash ? `magnet:?xt=urn:btih:${infoHash}` : ''),
      guid: tag('guid') || torrentLink || infoHash,
      pubDate: tag('pubDate'),
      seeders: Number(tag('nyaa:seeders') || 0) || 0,
      trusted: /^yes$/i.test(tag('nyaa:trusted')),
      remake: /^yes$/i.test(tag('nyaa:remake')),
      infoHash,
      size: tag('nyaa:size') || '',
      kind: 'torrent',
      host
    })
  }
  return items
}

/** Same truncation signal `cascadeSearch` escalates on — see `nyaaHtmlParse.js`. */
const NYAA_FEED_CAP = 75
// Keep independent control probes inside the observed Nyaa request ceiling. The production
// builder normally stays below it; this makes an unbudgeted control fail visibly instead of
// turning an HTTP 400 into a false “no release” result.
const NYAA_MAX_URL = 1100

async function searchNyaa (query, { category = '1_2', domain = 'nyaa.si' } = {}) {
  const q = String(query || '').trim()
  if (!q) return []
  // Default matches production's tracker scope (`cascadeSearch.fetchHost`): English-
  // translated anime. Callers pass `1_0` for the all-anime language fallback.
  // Genre-Hentai uses sukebei + `1_1` (same matrix as hostsFor / fetchTracker).
  const host = String(domain || 'nyaa.si').replace(/^https?:\/\//, '').replace(/\/.*$/, '') || 'nyaa.si'
  const cat = host.startsWith('sukebei')
    ? (category === '1_0' ? '1_0' : '1_1')
    : (category === '1_0' ? '1_0' : '1_2')
  const url = `https://${host}/?page=rss&c=${cat}&f=0&q=${encodeURIComponent(q)}`
  if (url.length > NYAA_MAX_URL) {
    throw new Error(`Nyaa query URL is ${url.length} characters (limit ${NYAA_MAX_URL}); split the query`)
  }
  const res = await fetch(url, { headers: { 'User-Agent': UA } })
  if (!res.ok) throw new Error(`Nyaa HTTP ${res.status} for q=${q}`)
  const xml = await res.text()
  const items = parseNyaaRssXml(xml, { host: host.startsWith('sukebei') ? 'sukebei' : 'nyaa' })
  // A full feed means nyaa truncated; RSS cannot reach past it at any query length.
  // The modal re-reads those queries seeder-first, so the probe must too or it
  // understates production — this harness reimplements the fetch rather than calling
  // `cascadeSearch`, and every such divergence is a way for the numbers to lie.
  // Set to compare against the pre-escalation numbers — both the app arm and the
  // independent reference run through here, so turning it off moves both together and
  // a status flip can be attributed to the app rather than to a stronger control.
  if (process.env.SHIRU_AUDIT_NO_ESCALATE) return items
  if (items.length < NYAA_FEED_CAP) return items
  try {
    const topUrl = nyaaHtmlUrl({ q, category: cat, sort: 'seeders', order: 'desc', domain: host })
    const topRes = await fetch(topUrl, { headers: { 'User-Agent': UA } })
    if (!topRes.ok) return items
    const seen = new Set(items.map((i) => String(i.infoHash || i.guid || i.title).toLowerCase()))
    for (const row of parseNyaaHtml(await topRes.text(), { host: host.startsWith('sukebei') ? 'sukebei' : 'nyaa' })) {
      const key = String(row.infoHash || row.guid || row.title).toLowerCase()
      if (!seen.has(key)) { seen.add(key); items.push(row) }
    }
  } catch { /* escalation is additive; a failure just leaves the RSS rows */ }
  return items
}

async function fetchAniMappings (anilistId) {
  try {
    const res = await fetch(`https://api.ani.zip/mappings?anilist_id=${anilistId}`, {
      headers: { 'User-Agent': UA }
    })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  }
}

async function fetchSeadex (anilistId) {
  try {
    const url = `https://releases.moe/api/collections/entries/records?expand=trs&filter=alID=${anilistId}&perPage=50`
    const res = await fetch(url, { headers: { 'User-Agent': UA } })
    if (!res.ok) return []
    const data = await res.json()
    return Array.isArray(data?.items) ? data.items : []
  } catch {
    return []
  }
}

/**
 * Tokyo Toshokan — cascade wave E.
 *
 * Left unprobed for a long time on the grounds that it is "extended only", which quietly
 * made every verdict about an old catalog entry unsafe: the harness would report that
 * nothing exists anywhere while the app's own extended search could reach the file.
 * `Combattler V` and `Ojii-san no Lamp` both audited as misses with Tokyo Toshokan
 * carrying subtitled rips of them.
 *
 * Its search ANDs every term and has no English-translated category, so the phrase-OR
 * ladder does not transfer — one plain title, exactly as `cascadeSearch` sends it.
 * @param {string} q
 */
async function fetchTokyoTosho (q) {
  const query = String(q || '').trim()
  if (!query) return []
  try {
    const url = tokyoToshoUrl({ q: query })
    const res = await fetchWithDeadline(url, HOST_FETCH_TIMEOUT_MS)
    if (!res.ok) return []
    return parseTokyoToshoFeed(await res.text())
  } catch {
    return []
  }
}

/**
 * TsukiHime — cascade wave E.
 *
 * Same ladder the cascade uses (`tsukihimeRequestLadder`), reimplemented over `fetch`
 * rather than the Electron IPC. The text rung is the one that matters here: its id
 * endpoints 404 on anything unmapped, which is precisely the obscure end of the library
 * this harness spends its time on.
 * @param {Array<Record<string, any>>} ladder
 */
async function fetchTsukihime (ladder) {
  for (const step of ladder) {
    try {
      let rows = []
      if (step.q) {
        const res = await fetchWithDeadline(
          `https://api.tsukihime.org/v1/search/torrents?q=${encodeURIComponent(step.q)}`,
          HOST_FETCH_TIMEOUT_MS
        )
        if (!res.ok) continue
        const data = await res.json()
        rows = data?.torrents || data?.results || data?.data || (Array.isArray(data) ? data : [])
      } else {
        const key = step.anilistId ? 'anilist' : 'anidb'
        const id = step.anilistId || step.anidbAid
        const a = await fetchWithDeadline(`https://api.tsukihime.org/v1/animes/${key}/${id}`, HOST_FETCH_TIMEOUT_MS)
        if (!a.ok) continue
        const anime = await a.json()
        const internal = anime?.id ?? anime?.data?.id
        if (!internal) continue
        const e = await fetchWithDeadline(
          `https://api.tsukihime.org/v1/animes/${internal}/episodes/${step.episode || 1}`,
          HOST_FETCH_TIMEOUT_MS
        )
        if (!e.ok) continue
        const data = await e.json()
        rows = data?.torrents || data?.data?.torrents || (Array.isArray(data) ? data : [])
      }
      const items = (Array.isArray(rows) ? rows : []).map(mapTsukihimeTorrent).filter(Boolean)
      if (items.length) return items
    } catch { /* try the next rung */ }
  }
  return []
}

async function fetchAnimetoshoItems (url) {
  try {
    const res = await fetchWithDeadline(url, HOST_FETCH_TIMEOUT_MS)
    if (!res.ok) return []
    return animetoshoRows(await res.json()).map(mapAnimetoshoRow).filter(Boolean)
  } catch {
    return []
  }
}

/**
 * The production cascade asks both EID (single episodes) and AID (series packs). These are
 * disjoint indexes, so treating AID as an empty-response fallback quietly loses batch-only
 * releases for completed shows.
 */
async function fetchAnimetoshoByIds (target, episode) {
  const eid = Number(target?.anidbEid)
  const aid = Number(target?.anidbAid)
  const year = Number(target?.year)
  const [eidRows, aidRows, archiveRows] = await Promise.all([
    Number.isFinite(eid) && eid > 0
      ? fetchAnimetoshoItems(`https://feed.animetosho.xyz/json/v1/episodes/${eid}`)
      : Promise.resolve([]),
    Number.isFinite(aid) && aid > 0
      ? fetchAnimetoshoItems(`https://feed.animetosho.xyz/json/v1/anime/${aid}?limit=100`)
      : Promise.resolve([]),
    (Number.isFinite(eid) && eid > 0) || (Number.isFinite(aid) && aid > 0)
      ? (archiveWorthAsking(year)
          ? fetchAnimetoshoItems(`https://feed.animetosho.org/json?${Number.isFinite(eid) && eid > 0 ? 'eid' : 'aid'}=${Number.isFinite(eid) && eid > 0 ? eid : aid}`)
          : Promise.resolve([]))
      : Promise.resolve([])
  ])
  const addressedEid = eidRows.map((item) => ({ ...item, episodeAddressed: true }))
  const addressedAid = markEpisodeAddressed(aidRows, target, episode)
  const addressedArchive = Number.isFinite(eid) && eid > 0
    ? archiveRows.map((item) => ({ ...item, episodeAddressed: true }))
    : markEpisodeAddressed(archiveRows, target, episode)
  /** @type {any[]} */
  const items = []
  mergeByHash(items, addressedEid, 'animetosho_eid')
  mergeByHash(items, addressedAid, 'animetosho_aid')
  mergeByHash(items, addressedArchive, 'animetosho_archive')
  return { items, eidRows: addressedEid, aidRows: addressedAid, archiveRows: addressedArchive }
}

/**
 * `fetch` with a deadline. Production bounds every host with `withHostTimeout`; this
 * harness had no equivalent, so a host that stops answering stalls the whole run instead
 * of costing one entry. Torrentio began tarpitting at ~20s per request partway through a
 * 3360-entry run and per-entry time went from 13s to 40s — the run was spending more time
 * waiting on one throttled host than on all the real work.
 * @param {string} url
 * @param {number} ms
 */
async function fetchWithDeadline (url, ms = HOST_FETCH_TIMEOUT_MS) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  timer.unref?.()
  try {
    return await fetch(url, { headers: { 'User-Agent': UA }, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

/** A direct, immutable torrent-metadata URL; magnets require a swarm round-trip. */
function httpTorrentUrl (item) {
  const candidates = [item?.link, item?.toshoUrl, item?.nyaaUrl, item?.guid]
  for (const raw of candidates) {
    const link = String(raw || '').trim()
    if (!link) continue
    if (isHttpTorrentMetadataUrl(link)) return link
    // SeaDex and a few host mappers retain a Nyaa view URL rather than its download link.
    // The download endpoint is deterministic for both Nyaa domains and commits to the
    // same info hash as the visible row.
    const nyaaView = link.match(/^(https?:\/\/(?:www\.)?(?:sukebei\.)?nyaa\.si)\/view\/(\d+)(?:[?#].*)?$/i)
    if (nyaaView) return `${nyaaView[1]}/download/${nyaaView[2]}.torrent`
  }
  return ''
}

/** Only v1 hexadecimal hashes can be safely looked up on AnimeTosho's hash endpoint. */
function normalizeV1InfoHash (value) {
  const hash = String(value || '').trim().toLowerCase()
  return /^[a-f0-9]{40}$/.test(hash) ? hash : null
}

/**
 * Index mappers normally set `infoHash`, but a few legacy rows only retain their magnet.
 * Read a literal hexadecimal btih as a fallback; a base32/multihash value stays unproven
 * instead of being guessed or coerced into a different torrent identity.
 */
function selectedV1InfoHash (selected) {
  const direct = normalizeV1InfoHash(selected?.infoHash)
  if (direct) return direct
  for (const value of [selected?.link, selected?.guid]) {
    const match = String(value || '').match(/[?&]xt=urn:btih:([a-f0-9]{40})(?:[&#]|$)/i)
    if (match) return match[1].toLowerCase()
  }
  return null
}

function torrentMetadataCacheKey (expectedInfoHash, url) {
  return `${expectedInfoHash || 'none'}\u0000${String(url || '')}`
}

function torrentMetadataCachePath (progressDir) {
  return path.join(progressDir, TORRENT_MANIFEST_CACHE_FILE)
}

/**
 * A successful metadata blob is immutable under its info hash, unlike a target verdict.
 * Persist only those byte-backed successes: a transient 429/504 must be retried after a
 * checkpoint resume, not fossilised as an "unavailable" conclusion.
 */
function selectedTorrentPersistentCache (progressDir) {
  const key = path.resolve(progressDir)
  let cache = selectedTorrentPersistentCaches.get(key)
  if (cache) return cache
  cache = { version: TORRENT_MANIFEST_CACHE_VERSION, entries: Object.create(null) }
  const cachePath = torrentMetadataCachePath(key)
  try {
    const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'))
    if (parsed?.version === TORRENT_MANIFEST_CACHE_VERSION && parsed.entries && typeof parsed.entries === 'object' && !Array.isArray(parsed.entries)) {
      cache.entries = parsed.entries
    }
  } catch (_) { /* a missing / partial cache is merely a cold cache */ }
  selectedTorrentPersistentCaches.set(key, cache)
  return cache
}

function saveSelectedTorrentPersistentCache (progressDir) {
  if (!progressDir) return
  const root = path.resolve(progressDir)
  const cache = selectedTorrentPersistentCache(root)
  const target = torrentMetadataCachePath(root)
  const staged = `${target}.${process.pid}.${Date.now()}.partial`
  try {
    fs.writeFileSync(staged, JSON.stringify(cache, null, 2))
    fs.renameSync(staged, target)
  } finally {
    if (fs.existsSync(staged)) {
      try { fs.unlinkSync(staged) } catch (_) {}
    }
  }
}

function cachedEvidencePath (progressDir, relativePath) {
  const stored = String(relativePath || '').replace(/\\/g, '/')
  if (!stored || path.isAbsolute(stored) || stored.split('/').some((part) => !part || part === '.' || part === '..')) return null
  const base = path.resolve(progressDir)
  const resolved = path.resolve(base, ...stored.split('/'))
  const relative = path.relative(base, resolved)
  if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null
  return resolved
}

/** Re-parse byte evidence before a checkpoint cache may reuse it for another target. */
async function cachedTorrentManifest (progressDir, key, expectedInfoHash) {
  if (!progressDir) return null
  const record = selectedTorrentPersistentCache(progressDir).entries[key]
  if (!record || record.fetchStatus !== 'fetched' || normalizeV1InfoHash(record.expectedInfoHash) !== expectedInfoHash) return null
  if (normalizeV1InfoHash(record?.manifest?.infoHash) !== expectedInfoHash) return null
  if (record.manifestSha256 !== sha256(JSON.stringify(record.manifest))) return null
  if (!/^[a-f0-9]{64}$/i.test(String(record.torrentSha256 || ''))) return null
  const evidencePath = cachedEvidencePath(progressDir, record.torrentEvidencePath)
  if (!evidencePath || !fs.existsSync(evidencePath) || sha256File(evidencePath) !== record.torrentSha256) return null
  if (Number(record.torrentBytes) !== fs.statSync(evidencePath).size) return null
  try {
    const manifest = normalizeTorrentManifest(await parseTorrent(fs.readFileSync(evidencePath)))
    if (JSON.stringify(manifest) !== JSON.stringify(record.manifest)) return null
  } catch (_) {
    return null
  }
  return { ...record, cacheHit: true }
}

function cacheTorrentManifest (progressDir, key, record) {
  if (!progressDir || record?.fetchStatus !== 'fetched' || !record.manifest) return
  const expected = normalizeV1InfoHash(record.expectedInfoHash)
  if (!expected || normalizeV1InfoHash(record.manifest.infoHash) !== expected) return
  const cache = selectedTorrentPersistentCache(progressDir)
  // Do not write target or verifier output here. This cache is only immutable metadata
  // evidence, and a later target always recomputes its own delivery verdict.
  cache.entries[key] = {
    expectedInfoHash: expected,
    source: record.source,
    url: record.url || null,
    fetchStatus: 'fetched',
    fetchReason: null,
    manifest: record.manifest,
    manifestSha256: record.manifestSha256,
    torrentEvidencePath: record.torrentEvidencePath,
    torrentSha256: record.torrentSha256,
    torrentBytes: record.torrentBytes
  }
  try { saveSelectedTorrentPersistentCache(progressDir) } catch (error) {
    console.warn(`  metadata cache checkpoint failed: ${String(error?.message || error).slice(0, 120)}`)
  }
}

async function waitForTorrentMetadataSlot () {
  const now = Date.now()
  const due = Math.max(now, nextTorrentMetadataRequestAt)
  nextTorrentMetadataRequestAt = due + TORRENT_MANIFEST_GAP_MS
  if (due > now) await sleep(due - now)
}

function normalizeTorrentManifest (parsed) {
  const files = Array.isArray(parsed?.files)
    ? parsed.files.map((file) => ({
      path: String(file?.path || file?.name || '').replace(/\\/g, '/'),
      length: Number(file?.length)
    })).filter((file) => file.path)
    : []
  return {
    infoHash: String(parsed?.infoHash || '').trim().toLowerCase() || null,
    name: String(parsed?.name || '').trim() || null,
    files
  }
}

/**
 * Keep the exact metadata bytes outside the JSON row. The report re-parses this file and
 * compares it with `manifest`, which is what binds a saved list of video paths to the
 * torrent's info hash after the live HTTP response is gone.
 */
function persistTorrentEvidence (progressDir, bytes, manifest) {
  const infoHash = String(manifest?.infoHash || '').trim().toLowerCase()
  const torrentSha256 = sha256(bytes)
  if (!/^[a-f0-9]{40,64}$/i.test(infoHash) || !/^[a-f0-9]{64}$/i.test(torrentSha256)) {
    throw new Error('torrent_evidence_identity_invalid')
  }
  const relativePath = path.posix.join('selected-torrent-metadata', `${infoHash}-${torrentSha256}.torrent`)
  const evidencePath = path.join(progressDir, ...relativePath.split('/'))
  fs.mkdirSync(path.dirname(evidencePath), { recursive: true })
  if (fs.existsSync(evidencePath)) {
    if (sha256File(evidencePath) !== torrentSha256) throw new Error('torrent_evidence_hash_collision')
  } else {
    const stagedPath = `${evidencePath}.${process.pid}.${Date.now()}.partial`
    fs.writeFileSync(stagedPath, bytes)
    if (sha256File(stagedPath) !== torrentSha256) throw new Error('torrent_evidence_write_hash_mismatch')
    fs.renameSync(stagedPath, evidencePath)
  }
  return { torrentEvidencePath: relativePath, torrentSha256, torrentBytes: bytes.byteLength }
}

function unavailableTorrentManifest (source, url, expectedInfoHash, fetchReason, extra = {}) {
  return {
    source,
    url: url || null,
    expectedInfoHash: expectedInfoHash || null,
    fetchStatus: 'unavailable',
    fetchReason,
    manifest: null,
    manifestSha256: null,
    ...extra
  }
}

function metadataResolverAttempt (method, result) {
  return {
    method,
    source: result?.source || null,
    url: result?.url || null,
    status: result?.fetchStatus || result?.status || 'unavailable',
    reason: result?.fetchReason || result?.reason || null,
    ...(result?.cacheHit ? { cacheHit: true } : {}),
    ...(result?.observedInfoHash ? { observedInfoHash: result.observedInfoHash } : {}),
    ...(Number.isFinite(result?.peers) ? { peers: result.peers } : {})
  }
}

function withMetadataResolverTrace (result, expectedInfoHash, attempts) {
  return {
    ...result,
    expectedInfoHash: expectedInfoHash || null,
    metadataResolver: {
      version: 'selected-torrent-metadata-v2',
      expectedInfoHash: expectedInfoHash || null,
      attempts
    }
  }
}

/**
 * Read direct HTTP metadata, and refuse a successful HTTP status unless the immutable
 * `info` dictionary hashes to the exact torrent that AutoGrab selected. A tracker mirror
 * returning a different `.torrent` is evidence of a transport failure, never a substitute.
 */
async function fetchTorrentManifestAt (url, progressDir, { source = 'http_torrent', expectedInfoHash = null } = {}) {
  const expected = normalizeV1InfoHash(expectedInfoHash)
  if (!expected) return unavailableTorrentManifest(source, url, null, 'candidate_infohash_unavailable')
  try {
    const res = await fetchWithDeadline(url, TORRENT_MANIFEST_TIMEOUT_MS)
    if (!res.ok) {
      return { ...unavailableTorrentManifest(source, url, expected, `http_${res.status}`), fetchStatus: 'http_error' }
    }
    const declaredLength = Number(res.headers.get('content-length'))
    if (Number.isFinite(declaredLength) && declaredLength > TORRENT_MANIFEST_MAX_BYTES) {
      return { ...unavailableTorrentManifest(source, url, expected, 'torrent_metadata_too_large'), fetchStatus: 'too_large' }
    }
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (bytes.byteLength < 16) {
      return { ...unavailableTorrentManifest(source, url, expected, 'torrent_metadata_too_small'), fetchStatus: 'invalid' }
    }
    if (bytes.byteLength > TORRENT_MANIFEST_MAX_BYTES) {
      return { ...unavailableTorrentManifest(source, url, expected, 'torrent_metadata_too_large'), fetchStatus: 'too_large' }
    }
    const manifest = normalizeTorrentManifest(await parseTorrent(bytes))
    const observedInfoHash = normalizeV1InfoHash(manifest.infoHash)
    if (observedInfoHash !== expected) {
      return {
        ...unavailableTorrentManifest(source, url, expected, 'torrent_infohash_mismatch'),
        fetchStatus: 'invalid',
        observedInfoHash: manifest.infoHash || null
      }
    }
    return {
      source,
      url,
      expectedInfoHash: expected,
      fetchStatus: 'fetched',
      fetchReason: null,
      manifest,
      manifestSha256: sha256(JSON.stringify(manifest)),
      ...persistTorrentEvidence(progressDir, bytes, manifest)
    }
  } catch (error) {
    return unavailableTorrentManifest(
      source,
      url,
      expected,
      String(error?.name || error?.message || 'torrent_metadata_fetch_failed').slice(0, 120)
    )
  }
}

/**
 * Cache only raw, hash-bound metadata by immutable hash/URL.  The in-memory promise map
 * prevents duplicate calls during one run; the persisted cache survives a safe resume and
 * is validated against its raw bytes before use.
 */
async function fetchCachedTorrentManifestAt (url, progressDir, { source, expectedInfoHash } = {}) {
  const expected = normalizeV1InfoHash(expectedInfoHash)
  if (!expected) return unavailableTorrentManifest(source || 'http_torrent', url, null, 'candidate_infohash_unavailable')
  const immutableKey = torrentMetadataCacheKey(expected, url)
  const inflightKey = `${path.resolve(progressDir || '.')}\u0000${immutableKey}`
  let pending = selectedTorrentManifestFetches.get(inflightKey)
  if (!pending) {
    pending = (async () => {
      const cached = await cachedTorrentManifest(progressDir, immutableKey, expected)
      if (cached) return cached
      await waitForTorrentMetadataSlot()
      const fetched = await fetchTorrentManifestAt(url, progressDir, { source, expectedInfoHash: expected })
      if (fetched.fetchStatus === 'fetched') cacheTorrentManifest(progressDir, immutableKey, fetched)
      return fetched
    })()
    selectedTorrentManifestFetches.set(inflightKey, pending)
  }
  return pending
}

function animetoshoHashRows (payload) {
  if (Array.isArray(payload)) return payload
  if (payload && typeof payload === 'object' && (payload.id || payload.info_hash || payload.torrent_hash)) return [payload]
  if (payload?.torrent && typeof payload.torrent === 'object') return [payload.torrent]
  return animetoshoRows(payload)
}

/**
 * AnimeTosho's hash endpoint is an exact address book, not a title search.  Its returned
 * row must re-state the requested hash before we derive any download URL from it.
 */
async function fetchAnimeToshoMetadataByExactHash (expectedInfoHash) {
  const expected = normalizeV1InfoHash(expectedInfoHash)
  if (!expected) return unavailableTorrentManifest('animetosho_hash_lookup', null, null, 'candidate_infohash_unavailable')
  let pending = selectedTorrentIndexLookups.get(expected)
  if (!pending) {
    pending = (async () => {
      const url = `https://feed.animetosho.xyz/json?show=torrent&hash=${encodeURIComponent(expected)}`
      await waitForTorrentMetadataSlot()
      try {
        const res = await fetchWithDeadline(url, TORRENT_MANIFEST_TIMEOUT_MS)
        if (!res.ok) return { ...unavailableTorrentManifest('animetosho_hash_lookup', url, expected, `http_${res.status}`), fetchStatus: 'http_error' }
        const payload = await res.json()
        let sawMappedRow = false
        for (const raw of animetoshoHashRows(payload)) {
          const mapped = mapAnimetoshoRow(raw)
          if (!mapped) continue
          sawMappedRow = true
          if (normalizeV1InfoHash(mapped.infoHash) !== expected) continue
          return {
            source: 'animetosho_hash_lookup',
            url,
            expectedInfoHash: expected,
            fetchStatus: 'matched',
            fetchReason: null,
            mapped,
            metadataUrl: httpTorrentUrl(mapped)
          }
        }
        return {
          ...unavailableTorrentManifest(
            'animetosho_hash_lookup',
            url,
            expected,
            sawMappedRow ? 'animetosho_hash_mismatch' : 'animetosho_hash_not_found'
          ),
          fetchStatus: sawMappedRow ? 'invalid' : 'unavailable'
        }
      } catch (error) {
        return unavailableTorrentManifest(
          'animetosho_hash_lookup',
          url,
          expected,
          String(error?.name || error?.message || 'animetosho_hash_lookup_failed').slice(0, 120)
        )
      }
    })()
    selectedTorrentIndexLookups.set(expected, pending)
  }
  return pending
}

// Verbatim app defaults (`common/modules/util.js`). This resolver is benchmark-only and
// never changes a user's tracker settings; pin util.js in the run fingerprint below so a
// changed default cannot silently alter a resumed benchmark's magnet reach.
const SHIRU_DEFAULT_TRACKERS = [
  'udp://open.stealth.si:80/announce',
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://exodus.desync.com:6969/announce',
  'udp://tracker.coppersurfer.tk:6969/announce',
  'udp://9.rarbg.to:2710/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'http://open.acgnxtracker.com:80/announce',
  'http://anidex.moe:6969/announce',
  'http://nyaa.tracker.wf:7777/announce',
  'https://tracker.nekobt.to/api/tracker/public/announce',
  'http://tracker.anirena.com:80/announce',
  'wss://tracker.openwebtorrent.com',
  'wss://tracker.webtorrent.dev',
  'wss://tracker.files.fm:7073/announce',
  'wss://tracker.btorrent.xyz/'
]

function selectedMetadataMagnet (selected, expectedInfoHash) {
  let magnet = `magnet:?xt=urn:btih:${expectedInfoHash}`
  const title = String(selected?.title || '').trim()
  if (title) magnet += `&dn=${encodeURIComponent(title)}`
  for (const tracker of SHIRU_DEFAULT_TRACKERS) magnet += `&tr=${encodeURIComponent(tracker)}`
  return magnet
}

function destroyMetadataOnlyClient (client) {
  return new Promise((resolve) => {
    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(finish, 2000)
    timer.unref?.()
    try { client?.destroy?.(finish) } catch (_) { finish() }
  })
}

async function metadataOnlyWebTorrentRuntime () {
  const [{ default: WebTorrent }, memoryStore] = await Promise.all([
    import('webtorrent'),
    import('memory-chunk-store')
  ])
  const MemoryChunkStore = memoryStore.default || memoryStore
  if (typeof WebTorrent !== 'function' || typeof MemoryChunkStore !== 'function') {
    throw new Error('webtorrent_metadata_runtime_invalid')
  }
  return { WebTorrent, MemoryChunkStore }
}

/**
 * Last-resort magnet resolution. `deselect:true` is non-negotiable: it causes WebTorrent
 * to request only BEP-9 metadata.  The in-memory store and immediate destroy guarantee this
 * audit never writes or downloads media payload bytes.
 */
async function fetchTorrentManifestViaMagnet (selected, progressDir, expectedInfoHash) {
  const expected = normalizeV1InfoHash(expectedInfoHash)
  const magnet = expected ? selectedMetadataMagnet(selected, expected) : ''
  if (!expected || !magnet) return unavailableTorrentManifest('magnet_metadata', magnet, null, 'candidate_infohash_unavailable')
  const immutableKey = torrentMetadataCacheKey(expected, `magnet:btih:${expected}`)
  const inflightKey = `${path.resolve(progressDir || '.')}\u0000${immutableKey}`
  let pending = selectedTorrentMagnetMetadataFetches.get(inflightKey)
  if (!pending) {
    pending = (async () => {
      const cached = await cachedTorrentManifest(progressDir, immutableKey, expected)
      if (cached) return cached
      const run = async () => {
        let WebTorrent
        let MemoryChunkStore
        try {
          ({ WebTorrent, MemoryChunkStore } = await metadataOnlyWebTorrentRuntime())
        } catch (error) {
          return unavailableTorrentManifest(
            'magnet_metadata',
            magnet,
            expected,
            `webtorrent_unavailable:${String(error?.message || error).slice(0, 90)}`
          )
        }
        return await new Promise((resolve) => {
          let client = null
          let torrent = null
          let settled = false
          let metadataReceived = false
          const finish = (result) => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            void destroyMetadataOnlyClient(client).then(() => resolve(result))
          }
          const timeout = () => {
            const peers = Number(torrent?.numPeers) || 0
            finish(unavailableTorrentManifest(
              'magnet_metadata',
              magnet,
              expected,
              peers ? 'magnet_metadata_timeout' : 'magnet_metadata_timeout_no_peers',
              { peers }
            ))
          }
          const timer = setTimeout(timeout, TORRENT_MANIFEST_MAGNET_TIMEOUT_MS)
          timer.unref?.()
          const fail = (error) => {
            if (metadataReceived) return
            const peers = Number(torrent?.numPeers) || 0
            finish(unavailableTorrentManifest(
              'magnet_metadata',
              magnet,
              expected,
              String(error?.message || error || 'magnet_metadata_error').slice(0, 120),
              { peers }
            ))
          }
          try {
            // DHT is enabled because stock Shiru does so unless the user explicitly disables
            // it; NAT traversal/LS discovery are intentionally off for this short-lived,
            // outbound-only audit client.
            client = new WebTorrent({
              dht: true,
              lsd: false,
              utp: false,
              natUpnp: false,
              natPmp: false,
              maxConns: TORRENT_MANIFEST_MAGNET_MAX_CONNS
            })
            client.on('error', fail)
            torrent = client.add(magnet, {
              deselect: true,
              store: MemoryChunkStore,
              storeCacheSlots: 0,
              destroyStoreOnDestroy: true,
              announce: SHIRU_DEFAULT_TRACKERS,
              uploads: 0
            })
            torrent.on('error', fail)
            torrent.once('metadata', () => {
              if (settled) return
              metadataReceived = true
              clearTimeout(timer)
              const bytes = torrent?.torrentFile ? new Uint8Array(torrent.torrentFile) : null
              void (async () => {
                if (!bytes || bytes.byteLength < 16) {
                  return finish({ ...unavailableTorrentManifest('magnet_metadata', magnet, expected, 'magnet_metadata_too_small'), fetchStatus: 'invalid' })
                }
                if (bytes.byteLength > TORRENT_MANIFEST_MAX_BYTES) {
                  return finish({ ...unavailableTorrentManifest('magnet_metadata', magnet, expected, 'torrent_metadata_too_large'), fetchStatus: 'too_large' })
                }
                try {
                  const manifest = normalizeTorrentManifest(await parseTorrent(bytes))
                  const observedInfoHash = normalizeV1InfoHash(manifest.infoHash)
                  if (observedInfoHash !== expected) {
                    return finish({
                      ...unavailableTorrentManifest('magnet_metadata', magnet, expected, 'torrent_infohash_mismatch'),
                      fetchStatus: 'invalid',
                      observedInfoHash: manifest.infoHash || null
                    })
                  }
                  return finish({
                    source: 'magnet_metadata',
                    url: magnet,
                    expectedInfoHash: expected,
                    fetchStatus: 'fetched',
                    fetchReason: null,
                    manifest,
                    manifestSha256: sha256(JSON.stringify(manifest)),
                    ...persistTorrentEvidence(progressDir, bytes, manifest)
                  })
                } catch (error) {
                  return finish(unavailableTorrentManifest(
                    'magnet_metadata',
                    magnet,
                    expected,
                    String(error?.message || error || 'magnet_metadata_parse_failed').slice(0, 120)
                  ))
                }
              })()
            })
          } catch (error) {
            fail(error)
          }
        })
      }
      // One live swarm at a time keeps this metadata probe bounded even if a caller later
      // parallelises entry probes. A previous error must not poison the next queue slot.
      const queued = queuedMagnetMetadata.then(run, run)
      queuedMagnetMetadata = queued.catch(() => {})
      const fetched = await queued
      if (fetched.fetchStatus === 'fetched') cacheTorrentManifest(progressDir, immutableKey, fetched)
      return fetched
    })()
    selectedTorrentMagnetMetadataFetches.set(inflightKey, pending)
  }
  return pending
}

/**
 * Resolve metadata in the same order as AutoGrab can obtain a usable torrent identity:
 * selected direct URL, then a strictly hash-equal index URL, then a bounded metadata-only
 * magnet probe.  A later path is never touched after an earlier hash-verified success.
 */
async function fetchSelectedTorrentManifest (selected, progressDir) {
  const expected = selectedV1InfoHash(selected)
  const directUrl = httpTorrentUrl(selected)
  const attempts = []
  if (!expected) {
    const unavailable = unavailableTorrentManifest('none', directUrl || null, null, 'candidate_infohash_unavailable')
    attempts.push(metadataResolverAttempt('candidate_direct_http', {
      source: 'candidate_direct_http',
      url: directUrl || null,
      fetchStatus: 'skipped',
      fetchReason: 'candidate_infohash_unavailable'
    }))
    return withMetadataResolverTrace(unavailable, null, attempts)
  }

  if (directUrl) {
    const direct = await fetchCachedTorrentManifestAt(directUrl, progressDir, {
      source: 'http_torrent',
      expectedInfoHash: expected
    })
    attempts.push(metadataResolverAttempt('candidate_direct_http', direct))
    if (direct.fetchStatus === 'fetched' && direct.manifest) return withMetadataResolverTrace(direct, expected, attempts)
  } else {
    attempts.push(metadataResolverAttempt('candidate_direct_http', {
      source: 'candidate_direct_http',
      url: null,
      fetchStatus: 'unavailable',
      fetchReason: 'no_direct_torrent_url'
    }))
  }

  const index = await fetchAnimeToshoMetadataByExactHash(expected)
  attempts.push(metadataResolverAttempt('animetosho_exact_infohash_lookup', index))
  if (index.fetchStatus === 'matched' && index.metadataUrl) {
    const fromIndex = await fetchCachedTorrentManifestAt(index.metadataUrl, progressDir, {
      source: 'animetosho_hash_http',
      expectedInfoHash: expected
    })
    attempts.push(metadataResolverAttempt('animetosho_exact_infohash_metadata', fromIndex))
    if (fromIndex.fetchStatus === 'fetched' && fromIndex.manifest) return withMetadataResolverTrace(fromIndex, expected, attempts)
  } else if (index.fetchStatus === 'matched') {
    attempts.push(metadataResolverAttempt('animetosho_exact_infohash_metadata', {
      source: 'animetosho_hash_http',
      url: null,
      fetchStatus: 'unavailable',
      fetchReason: 'animetosho_hash_row_no_direct_torrent_url'
    }))
  }

  const magnet = await fetchTorrentManifestViaMagnet(selected, progressDir, expected)
  attempts.push(metadataResolverAttempt('magnet_metadata_only', magnet))
  return withMetadataResolverTrace(magnet, expected, attempts)
}

function metadataResolverAssert (condition, message) {
  if (!condition) throw new Error(`metadata resolver self-test: ${message}`)
}

/**
 * Offline regression seam for the ordered HTTP paths. It proves a direct mismatched torrent
 * cannot be certified, that an exact hash lookup may recover the selected hash, and that a
 * cache carries raw metadata only — never a target-specific delivery verdict.
 */
async function metadataResolverSelftest () {
  const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-metadata-resolver-'))
  const originalFetch = globalThis.fetch
  const goodBytes = Buffer.from('d4:infod6:lengthi1e4:name4:test12:piece lengthi16384e6:pieces20:aaaaaaaaaaaaaaaaaaaaee')
  const wrongBytes = Buffer.from('d4:infod6:lengthi1e4:name5:wrong12:piece lengthi16384e6:pieces20:bbbbbbbbbbbbbbbbbbbbee')
  const expected = normalizeV1InfoHash((await parseTorrent(goodBytes)).infoHash)
  let indexRequests = 0
  try {
    globalThis.fetch = async (rawUrl) => {
      const url = String(rawUrl)
      if (url.startsWith('https://feed.animetosho.xyz/json?show=torrent&hash=')) {
        indexRequests++
        return new Response(JSON.stringify({
          id: 1,
          info_hash: expected,
          title: '[Fixture] Test - 01',
          torrent_url: 'https://metadata.fixture/good.torrent'
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (url === 'https://metadata.fixture/good.torrent') return new Response(goodBytes, { status: 200 })
      if (url === 'https://metadata.fixture/wrong.torrent') return new Response(wrongBytes, { status: 200 })
      throw new Error(`unexpected fixture URL: ${url}`)
    }

    const viaIndex = await fetchSelectedTorrentManifest({
      title: '[Fixture] Test - 01',
      infoHash: expected,
      link: `magnet:?xt=urn:btih:${expected}`
    }, fixtureDir)
    metadataResolverAssert(viaIndex.fetchStatus === 'fetched', 'exact hash lookup did not fetch metadata')
    metadataResolverAssert(viaIndex.source === 'animetosho_hash_http', 'exact hash lookup did not use its direct metadata URL')
    metadataResolverAssert(viaIndex.manifest?.infoHash === expected, 'index metadata hash was not bound to candidate')
    metadataResolverAssert(viaIndex.metadataResolver?.attempts?.[0]?.reason === 'no_direct_torrent_url', 'magnet unexpectedly skipped ordered direct check')
    metadataResolverAssert(viaIndex.metadataResolver?.attempts?.[1]?.status === 'matched', 'exact hash lookup was not recorded')

    const mismatchedDirect = await fetchSelectedTorrentManifest({
      title: '[Fixture] Test - 01',
      infoHash: expected,
      link: 'https://metadata.fixture/wrong.torrent'
    }, fixtureDir)
    metadataResolverAssert(mismatchedDirect.fetchStatus === 'fetched', 'exact hash fallback did not recover direct mismatch')
    metadataResolverAssert(mismatchedDirect.metadataResolver?.attempts?.[0]?.reason === 'torrent_infohash_mismatch', 'wrong direct metadata was not rejected')
    metadataResolverAssert(mismatchedDirect.metadataResolver?.attempts?.[1]?.status === 'matched', 'wrong direct metadata skipped exact hash lookup')

    const directCached = await fetchSelectedTorrentManifest({
      title: '[Fixture] Test - 01',
      infoHash: expected,
      link: 'https://metadata.fixture/good.torrent'
    }, fixtureDir)
    metadataResolverAssert(directCached.fetchStatus === 'fetched', 'cached direct metadata was not usable')
    metadataResolverAssert(directCached.metadataResolver?.attempts?.length === 1, 'successful direct metadata did not short-circuit fallbacks')
    metadataResolverAssert(indexRequests === 1, 'a successful direct metadata path still called the index')

    const cache = JSON.parse(fs.readFileSync(torrentMetadataCachePath(fixtureDir), 'utf8'))
    const cacheEntries = Object.values(cache.entries || {})
    metadataResolverAssert(cacheEntries.length >= 1, 'immutable metadata cache was not checkpointed')
    metadataResolverAssert(cacheEntries.every((entry) => !Object.hasOwn(entry, 'verification') && !Object.hasOwn(entry, 'deliveryPlan')), 'target verdict leaked into immutable metadata cache')
    console.log('metadata resolver self-test: ordered hash-bound HTTP fallback and checkpoint cache passed')
  } finally {
    globalThis.fetch = originalFetch
    selectedTorrentPersistentCaches.delete(path.resolve(fixtureDir))
    try { fs.rmSync(fixtureDir, { recursive: true, force: true }) } catch (_) {}
  }
}

/**
 * Replay the torrent worker's file-selection result over a parsed manifest.
 *
 * The client selects every file on an empty match; for audit purposes the video subset is
 * the relevant delivery surface, while the explicit fallback flag preserves that fact.
 */
async function verifySelectedTorrentFiles (selected, target, { dry = false, progressDir = null } = {}) {
  const fetched = dry
    ? { source: 'none', url: null, fetchStatus: 'not_fetched_dry', fetchReason: 'dry_run', manifest: null, manifestSha256: null }
    : await fetchSelectedTorrentManifest(selected, progressDir)
  const delivery = seasonalManifestDeliverySelection(target, selected?.title || '', fetched.manifest, {
    resolvedEpisode: selected?.matchedEpisode,
    fileIndexHints: deliveryFileIndexHintsForCandidate(selected)
  })
  return {
    version: BENCHMARK_FILE_VERIFIER_VERSION,
    source: fetched.source,
    url: fetched.url,
    fetchStatus: fetched.fetchStatus,
    fetchReason: fetched.fetchReason,
    metadataResolver: fetched.metadataResolver || null,
    manifest: fetched.manifest,
    manifestSha256: fetched.manifestSha256,
    torrentEvidenceVersion: BENCHMARK_TORRENT_EVIDENCE_VERSION,
    torrentEvidencePath: fetched.torrentEvidencePath || null,
    torrentSha256: fetched.torrentSha256 || null,
    torrentBytes: Number.isFinite(fetched.torrentBytes) ? fetched.torrentBytes : null,
    deliveryPlan: delivery.deliveryPlan,
    deliverySelectedFileIndexes: delivery.selectedFileIndexes,
    deliveryWholePackFallback: delivery.wholePackFallback,
    deliveryUsedFileIndexHint: !!delivery.usedFileIndexHint,
    deliveryFileIndexHintStatus: delivery.fileIndexHintStatus || null,
    verification: verifyBenchmarkTorrentManifest(selected, target, fetched.manifest, delivery)
  }
}

/**
 * Torrentio, addressed exactly the way `cascadeSearch.fetchHost` does. It is a Wave A
 * host in production, so leaving it out of the probe understated the app — the harness
 * reimplements the fetch instead of calling the cascade, and every host it omits is a
 * way for the audit to report a miss the real app would not have.
 * @param {any} mappings
 * @param {{ episode: number, mappedEpisode?: number|null, season?: number|null, movie?: boolean }} opts
 */
/**
 * Circuit breaker for a slow host.
 *
 * A flat deadline is the wrong tool here. Torrentio spent this run answering correctly in
 * ~20s (verified through a second exit IP, so it is the service and not our address), and
 * because the harness had no timeout it *kept the data* — 475 of the first 1337 entries
 * carry Torrentio rows. Cutting it off at 8s would have been faster and quietly wrong: an
 * audit that drops a host reports coverage the app would have found.
 *
 * So: give it a generous deadline, and only stop asking once it has actually failed
 * repeatedly. Then re-test occasionally, because a slow service recovers. Every entry
 * records what happened, so a later pass can re-probe exactly the ones that missed out
 * instead of guessing from timestamps.
 */
const torrentioBreaker = {
  consecutiveFailures: 0,
  open: false,
  skipped: 0,
  attempted: 0,
  succeeded: 0,
  /** Re-test after this many skipped entries, so a recovery is picked up mid-run. */
  probeEvery: 40,
  sinceProbe: 0,
  /** Trip only after a clear run of failures — one timeout is noise. */
  threshold: 5,
  /**
   * Latch the circuit open for the whole run. Set when the host is known to be degraded
   * and re-testing is just paying the deadline over and over for the same answer — at 25s
   * a probe, a re-test every 40 entries is still ~10 minutes wasted per thousand. Every
   * affected entry is flagged `torrentioSkipped`, so the set to re-probe later is exact
   * rather than a guess from timestamps.
   */
  disabled: !!process.env.SHIRU_AUDIT_SKIP_TORRENTIO,
  shouldTry () {
    if (this.disabled) { this.skipped++; return false }
    if (!this.open) return true
    if (++this.sinceProbe >= this.probeEvery) { this.sinceProbe = 0; return true }
    this.skipped++
    return false
  },
  onResult (ok) {
    this.attempted++
    if (ok) {
      this.succeeded++
      this.consecutiveFailures = 0
      if (this.open) {
        this.open = false
        console.log('  [torrentio] responding again — circuit closed')
      }
      return
    }
    this.consecutiveFailures++
    if (!this.open && this.consecutiveFailures >= this.threshold) {
      this.open = true
      this.sinceProbe = 0
      console.log(`  [torrentio] ${this.consecutiveFailures} consecutive failures — circuit open, re-testing every ${this.probeEvery} entries`)
    }
  }
}

async function fetchTorrentio (mappings, opts) {
  const url = torrentioUrl({
    kitsuId: mappings?.mappings?.kitsu_id ?? undefined,
    imdbId: mappings?.mappings?.imdb_id || undefined,
    episode: opts.episode,
    mappedEpisode: opts.mappedEpisode ?? undefined,
    season: opts.season ?? undefined,
    movie: !!opts.movie
  })
  if (!url) return []
  if (!torrentioBreaker.shouldTry()) return []
  try {
    const res = await fetchWithDeadline(url, TORRENTIO_TIMEOUT_MS)
    if (!res.ok) { torrentioBreaker.onResult(false); return [] }
    const json = await res.json()
    torrentioBreaker.onResult(true)
    return (json?.streams || []).map(mapTorrentioStream).filter(Boolean)
  } catch {
    torrentioBreaker.onResult(false)
    return []
  }
}

/** Mirror of common/modules/anime/aniIds.js — kept local to avoid @/ alias in Node. */
function anidbEidFromMappings (mappings, episode) {
  const ep = Number(episode)
  if (!Number.isFinite(ep) || !mappings?.episodes) return null
  const row = mappings.episodes[ep] || mappings.episodes[String(ep)]
  const eid = row?.anidbEid ?? row?.anidb_eid
  return eid != null ? Number(eid) : null
}

/**
 * Freeze only relation identities that can disambiguate a sibling at report time. Older
 * exports do not contain titles here; that is intentionally represented as no evidence,
 * never guessed from a shared franchise stem.
 */
function relatedTitleSnapshot (entry) {
  const seen = new Set()
  const related = []
  for (const edge of entry?.relations?.edges || []) {
    const node = edge?.node || {}
    const id = Number(node.id)
    if (!Number.isFinite(id) || id === Number(entry?.id) || seen.has(id)) continue
    seen.add(id)
    const titles = [...new Set([
      node.title?.romaji,
      node.title?.english,
      node.title?.userPreferred,
      ...(node.synonyms || [])
    ].map((value) => String(value || '').trim()).filter((value) => value.length > 1))]
    related.push({
      id,
      relationType: edge?.relationType || null,
      format: node.format || null,
      episodes: Number(node.episodes) || null,
      year: Number(node.seasonYear || node.startDate?.year) || null,
      titles
    })
  }
  return related
}

/**
 * JSON is the on-disk evidence format. Taking this copy now prevents a later in-process
 * mutation of the library/mapping object from changing a probe's supposedly frozen inputs.
 * @param {any} value
 * @returns {any}
 */
function frozenJson (value) {
  if (value == null) return null
  return JSON.parse(JSON.stringify(value))
}

/**
 * `priorPartOffset` may walk a PREQUEL chain through the in-memory library. Persist just the
 * reachable nodes that its resolver could have returned, rather than serialising a whole
 * 1,000-entry corpus into every probe. Their relation edges remain intact, so an offline report
 * can run the exact same walk and notices a forged absolute/continuous episode number.
 * @param {any} entry
 * @param {(id: number) => any} [resolveMedia]
 */
function frozenPrequelMedia (entry, resolveMedia) {
  const resolverAvailable = typeof resolveMedia === 'function'
  if (!resolverAvailable) return { resolverAvailable: false, truncated: false, media: [], unresolvedIds: [] }
  const rootId = Number(entry?.id)
  const seen = new Set(Number.isFinite(rootId) ? [rootId] : [])
  const pending = [entry]
  const media = []
  const unresolvedIds = []
  let truncated = false
  // A valid season/part chain is tiny. This cap makes a malformed cyclic/branching library
  // explicit evidence failure instead of silently creating an enormous probe record.
  const LIMIT = 32
  while (pending.length) {
    const current = pending.shift()
    const format = String(current?.format || '')
    const edges = (current?.relations?.edges || []).filter(
      (edge) => edge?.relationType === 'PREQUEL' && String(edge?.node?.format || '') === format
    )
    for (const edge of edges) {
      const id = Number(edge?.node?.id)
      if (!Number.isFinite(id) || seen.has(id)) continue
      const next = resolveMedia(id)
      if (!next) {
        seen.add(id)
        unresolvedIds.push(id)
        continue
      }
      if (media.length >= LIMIT) {
        truncated = true
        continue
      }
      seen.add(id)
      media.push(frozenJson(next))
      pending.push(next)
    }
  }
  return { resolverAvailable: true, truncated, media, unresolvedIds }
}

/**
 * Return the exact ignored-table record that supplied a target's fallback year.  It is a
 * source input rather than a derived target convenience: without the id, value, path, and
 * raw-byte hash a later report cannot distinguish a real override from a hand-written year.
 */
function shortTitleYearOverrideFor (entry) {
  const anilistId = Number(entry?.id)
  const value = Number(SHORT_TITLE_YEARS[String(anilistId)])
  if (
    !Number.isFinite(anilistId) || anilistId <= 0 ||
    !Number.isFinite(value) || value <= 0 ||
    !SHORT_TITLE_YEARS_SOURCE.present ||
    !/^[a-f0-9]{64}$/i.test(String(SHORT_TITLE_YEARS_SOURCE.sha256 || ''))
  ) return null
  return {
    anilistId,
    value,
    tablePath: SHORT_TITLE_YEARS_SOURCE.path,
    tableSha256: SHORT_TITLE_YEARS_SOURCE.sha256
  }
}

/**
 * Record which inspectable source supplied the release-year gate. Most targets use AniList's
 * season/start year directly; the rare short-title table remains labelled rather than being
 * disguised as a source response.
 * @param {any} entry
 * @param {any} target
 */
function frozenYearEvidence (entry, target) {
  const seasonYear = Number(entry?.seasonYear)
  if (Number.isFinite(seasonYear) && seasonYear > 0) {
    return { source: 'media_season_year', value: seasonYear }
  }
  const startYear = Number(entry?.startDate?.year)
  if (Number.isFinite(startYear) && startYear > 0) {
    return { source: 'media_start_date_year', value: startYear }
  }
  const value = Number(target?.year)
  if (!(Number.isFinite(value) && value > 0)) return { source: 'none', value: null }
  const override = shortTitleYearOverrideFor(entry)
  // `buildTarget` has no other fallback year source. Preserve an explicit invalid source if
  // that invariant ever changes, rather than disguising it as a legitimate table override.
  if (!override || override.value !== value) return { source: 'unbound_short_title_override', value }
  return { source: 'short_title_override', value, shortTitleYearOverride: override }
}

/**
 * Frozen, human-readable source inputs for the target oracle. `aniZipMapping` is deliberately
 * the complete response: a hash alone cannot reveal whether a wrong `seasonNumber` / parent
 * mapping was pinned, while a complete response lets an offline auditor replay the derivation.
 * @param {any} entry
 * @param {any} mappings
 * @param {any} parentMappings
 * @param {any} target
 * @param {(id: number) => any} [resolveMedia]
 */
function benchmarkTargetEvidence (entry, mappings, parentMappings, target, resolveMedia) {
  return {
    version: TARGET_EVIDENCE_VERSION,
    requestedEpisode: Number(target?.nextEpisode),
    media: frozenJson(entry),
    aniZipMapping: frozenJson(mappings),
    // This is the exact PARENT node selected by extrasParentMedia, not a franchise-stem guess.
    extrasParentMedia: frozenJson(extrasParentMedia(entry)),
    parentAniZipMapping: frozenJson(parentMappings),
    prequelGraph: frozenPrequelMedia(entry, resolveMedia),
    year: frozenYearEvidence(entry, target)
  }
}

/** Coverage tests always use episode 1 (avoids airing next-ep index gaps). */
function probeEpisode (_entry) {
  return 1
}

function buildTarget (entry, mappings, episode, { expand = false, resolveMedia = null, parentMappings = null } = {}) {
  const mappingTitles = titlesFromAniMappings(mappings)
  const { searchPriority, matchTitles } = collectTitleSources(entry, {}, {
    mappingTitles,
    localeTitleKeys: localeTitleKeys(mappings)
  })
  const seasonHint = resolveSeasonHint(entry, mappings, episode)
  const extrasParentSeasonHint = resolveExtrasParentSeasonHint(entry, parentMappings)
  const searchSeasonHint = shouldSearchUntagged(entry.id) ? undefined : (seasonHint || undefined)
  const expanded = expandTitleVariants(matchTitles, {
    forSearch: searchPriority,
    seasonHint: searchSeasonHint
  })
  let searchQueries = expanded.searchQueries
  if (expand) {
    // Over-budget: keep more stems (english/romaji/synonyms/season forms)
    const big = expandTitleVariants(matchTitles, {
      forSearch: searchPriority,
      seasonHint: searchSeasonHint
    })
    // Re-expand without slice by collecting from each priority title individually
    /** @type {string[]} */
    const all = []
    const seen = new Set()
    for (const raw of searchPriority) {
      const one = expandTitleVariants([raw], {
        forSearch: [raw],
        seasonHint: searchSeasonHint
      })
      for (const q of one.searchQueries) {
        const k = foldAlnum(q)
        if (!k || seen.has(k)) continue
        seen.add(k)
        all.push(q)
      }
    }
    // Also add plain english/romaji season forms
    for (const t of [entry.title?.english, entry.title?.romaji, ...mappingTitles].filter(Boolean)) {
      if (!isLatinSearchable(t)) continue
      const body = stripSeasonWords(t).body || t
      const s = Number(seasonHint)
      if (s > 1 && !shouldSearchUntagged(entry.id)) {
        const ord = seasonOrdinalLabel(s)
        for (const form of [
          ord ? `${body} ${ord} Season` : null,
          `${body} S${s}`,
          `${body} Season ${s}`
        ].filter(Boolean)) {
          const k = foldAlnum(form)
          if (!seen.has(k) && isLatinSearchable(form)) {
            seen.add(k)
            all.push(form)
          }
        }
      } else if (!seen.has(foldAlnum(t))) {
        seen.add(foldAlnum(t))
        all.push(String(t))
      }
    }
    // Per-title expand misses cross-title compound-suffix drops ("monogatari" alone
    // looks fine until bakemonogatari is in the same pool).
    const cleaned = all.filter((q) => !isCompoundSuffixStem(q, all))
    searchQueries = (cleaned.length ? cleaned : all).slice(0, 12)
  }

  const mediaTitles = [
    entry.title?.romaji,
    entry.title?.english,
    entry.title?.userPreferred,
    ...(entry.synonyms || [])
  ].filter(Boolean)
  // Cour offset mirrors production (`workQueue` + `priorPartOffset`): Part 2 uses the
  // immediate prequel length; Part 3+ needs a complete PREQUEL chain walk through the
  // library snapshot; named later ONA arcs without Part/seasonHint still get the offset.
  const { priorPartEpisodes, priorChainComplete } = priorPartOffset(entry, {
    resolveMedia,
    titles: mediaTitles
  })
  const absoluteEpisode = resolveAbsoluteEpisodeForTarget({
    mappings,
    episode,
    titles: mediaTitles,
    format: entry.format,
    episodes: entry.episodes,
    priorPartEpisodes,
    priorChainComplete,
    seasonHint
  })
  const tvSlotEpisode = resolveTvSlotEpisodeForTarget({
    titles: mediaTitles,
    format: entry.format,
    episodes: entry.episodes
  })
  // Season-continuous numbering, which is its own thing — not the part-relative episode
  // and not the franchise absolute. A Part 2 cour restarts at 1 on AniList, but
  // SubsPlease/ASW keep counting through the season: Part 2 ep 1 ships as "S2 - 13"
  // while ani.zip's absolute for it is 38. Production (workQueue) already passes this;
  // the harness did not, so every cour-split show measured worse here than it behaves.
  const mappedEpisode = mappedEpisodeFromMappings(mappings, episode)
  const absoluteEpisodePrior = episode > 1 ? absoluteFromMappings(mappings, episode - 1) : null
  const anidbAid = mappings?.mappings?.anidb_id != null ? Number(mappings.mappings.anidb_id) : undefined
  const anidbEid = anidbEidFromMappings(mappings, episode)
  const shortTitleYearOverride = shortTitleYearOverrideFor(entry)
  // Titles exactly as the metadata sources give them — no createBaselineTitles, no
  // pickTitlesForOr, no locale filter. This is the control set: the reference probe and
  // the cross-show check both run off it, so a bug in the title pipeline cannot hide
  // from them by corrupting both sides at once (which is how the Slayers article bug
  // survived 662 entries — production and the "independent" reference agreed because
  // they were the same code).
  const rawSearchTitles = [...new Set([
    entry.title?.romaji,
    entry.title?.english,
    entry.title?.userPreferred,
    ...(entry.synonyms || []),
    ...Object.entries(mappings?.titles || {})
      .filter(([lang]) => /^(?:x-jat|en|ja-latn)/i.test(lang))
      .map(([, v]) => v)
  ].map((t) => String(t || '').trim()).filter((t) => t.length > 1))]
  return {
    anilistId: entry.id,
    titles: expanded.titles,
    searchQueries,
    searchPriority,
    mappingTitles,
    nextEpisode: episode,
    progress: entry.progress || 0,
    latestAired: entry.episodes || episode,
    behind: 0,
    enabled: true,
    rawSearchTitles,
    mappedEpisode: mappedEpisode ?? undefined,
    absoluteEpisode: absoluteEpisode ?? undefined,
    absoluteEpisodePrior: absoluteEpisodePrior ?? undefined,
    tvSlotEpisode: tvSlotEpisode ?? undefined,
    seasonHint: seasonHint || undefined,
    extrasParentSeasonHint: extrasParentSeasonHint ?? undefined,
    anidbAid: Number.isFinite(anidbAid) ? anidbAid : undefined,
    anidbEid: anidbEid ?? undefined,
    displayTitle: entry.title?.romaji || entry.title?.english || String(entry.id),
    title: entry.title?.romaji || undefined,
    english: entry.title?.english || undefined,
    listStatus: entry.listStatus || undefined,
    preferredGroup: undefined,
    resolution: '1080',
    year:
      Number(entry.seasonYear || entry.startDate?.year) ||
      shortTitleYearOverride?.value ||
      undefined,
    format: entry.format || undefined,
    episodes: Number(entry.episodes) > 0 ? Number(entry.episodes) : undefined,
    airing: String(entry.mediaStatus || '').toUpperCase() === 'RELEASING',
    nativeTitles: nativeTitlesFor(entry, mappings),
    mediaIsAdult: !!entry.isAdult,
    mediaGenres: Array.isArray(entry.genres) ? entry.genres.slice() : undefined,
    relatedTitles: relatedTitleSnapshot(entry)
  }
}

/**
 * The report must be able to reproduce the verifier's inputs without consulting mutable
 * AniList or ani.zip data again. Keep this intentionally explicit instead of serializing the
 * entire runtime target, whose shape can drift without notice.
 */
function benchmarkTargetSnapshot (target, mappings, parentMappings = null, { entry = null, resolveMedia = null } = {}) {
  const targetEvidence = entry
    ? benchmarkTargetEvidence(entry, mappings, parentMappings, target, resolveMedia)
    : null
  return {
    builderVersion: TARGET_BUILDER_VERSION,
    anilistId: target.anilistId,
    rawSearchTitles: target.rawSearchTitles || [],
    titles: target.titles || [],
    mappingTitles: target.mappingTitles || [],
    searchPriority: target.searchPriority || [],
    searchQueries: target.searchQueries || [],
    format: target.format || null,
    episodes: target.episodes ?? null,
    nextEpisode: target.nextEpisode,
    latestAired: target.latestAired ?? null,
    progress: target.progress ?? null,
    mappedEpisode: target.mappedEpisode ?? null,
    absoluteEpisode: target.absoluteEpisode ?? null,
    absoluteEpisodePrior: target.absoluteEpisodePrior ?? null,
    tvSlotEpisode: target.tvSlotEpisode ?? null,
    episodeNumbering: target.episodeNumbering ?? null,
    episodeOffset: target.episodeOffset ?? null,
    partHint: target.partHint ?? null,
    allowedEpisodes: allowedSearchEpisodes(target),
    seasonHint: target.seasonHint ?? null,
    extrasParentSeasonHint: target.extrasParentSeasonHint ?? null,
    anidbAid: target.anidbAid ?? null,
    anidbEid: target.anidbEid ?? null,
    year: target.year ?? null,
    airing: !!target.airing,
    resolution: target.resolution || null,
    nativeTitles: target.nativeTitles || [],
    relatedTitles: target.relatedTitles || [],
    mappingSha256: mappings ? sha256(JSON.stringify(mappings)) : null,
    parentMappingSha256: parentMappings ? sha256(JSON.stringify(parentMappings)) : null,
    relationSnapshotSha256: sha256(JSON.stringify(target.relatedTitles || [])),
    targetEvidence,
    targetEvidenceSha256: targetEvidence ? sha256(JSON.stringify(targetEvidence)) : null
  }
}

/**
 * Merge Nyaa hits by hash/title, accumulating which query roles found each row.
 * @param {any[]} into
 * @param {any[]} items
 * @param {string} [role]
 */
function mergeByHash (into, items, role) {
  /** @type {Map<string, any>} */
  const byKey = new Map(into.map((i) => [(i.infoHash || i.guid || i.title).toLowerCase(), i]))
  for (const it of items) {
    const k = (it.infoHash || it.guid || it.title).toLowerCase()
    const existing = byKey.get(k)
    if (existing) {
      if (role) {
        if (!existing._queryRoles) existing._queryRoles = new Set()
        existing._queryRoles.add(role)
      }
      continue
    }
    if (role) it._queryRoles = new Set([role])
    byKey.set(k, it)
    into.push(it)
  }
  return into
}

async function runQueries (specs, { gapMs = GAP_MS, dry = false, domain = 'nyaa.si', category = '1_2' } = {}) {
  /** @type {any[]} */
  const all = []
  /** @type {Array<{ q: string, role?: string, count: number }>} */
  const queryHits = []
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i]
    const q = typeof spec === 'string' ? spec : spec.q
    const role = typeof spec === 'string' ? undefined : spec.role
    if (dry) {
      queryHits.push({ q, role, count: 0 })
      continue
    }
    let items = []
    try {
      items = await searchNyaa(q, { domain, category })
    } catch (e) {
      console.warn(`  Nyaa fail q="${q}": ${e.message}`)
    }
    queryHits.push({ q, role, count: items.length })
    mergeByHash(all, items, role)
    if (i < specs.length - 1) await sleep(gapMs)
  }
  return { items: all, queryHits }
}

/**
 * Production Nyaa path: OR specs escalate until a non-pack accept (cascade parity).
 * @param {Array<{ q: string, role?: string }>} specs
 * @param {any} target
 * @param {{ gapMs?: number, dry?: boolean }} [opts]
 */
async function runOrEscalate (specs, target, { gapMs = GAP_MS, dry = false, domain = 'nyaa.si', category = '1_2', nsfwMode = 'sfw' } = {}) {
  /** @type {any[]} */
  let merged = []
  /** @type {Array<{ q: string, role?: string, count: number }>} */
  const queryHits = []
  let stoppedAt = null
  // Run the whole ladder, always. The modal is what coverage is judged on and it runs
  // every spec (`listAll`); stopping at the first acceptable single measures AutoGrab
  // instead, and that hides real groups — Jigokuraku S2 reports one group that way,
  // because SubsPlease is only reachable by `or_episode_head`, which never ran.
  // `stoppedAt` still records where AutoGrab *would* have stopped, so the request-cost
  // figures stay honest.
  for (let i = 0; i < specs.length; i++) {
    const part = await runQueries([specs[i]], { gapMs: 0, dry, domain, category })
    queryHits.push(...part.queryHits)
    merged = mergeByHash(merged, part.items, specs[i].role)
    if (!dry && stoppedAt == null) {
      const ranked = await rankAccept(merged, target, DEFAULT_SETTINGS)
      if (ranked.accepted.filter((a) => !a.isPack).length >= 1) {
        stoppedAt = specs[i].role || `or_${i}`
      }
    }
    if (i < specs.length - 1 && !dry) await sleep(gapMs)
  }

  // Cascade parity: when English-translated (1_2) found nothing acceptable, retry
  // against all anime (1_0) using the same query ladder as production
  // (`buildLanguageFallbackQueries`). Skip for sukebei — language fallback is a
  // Nyaa SFW-category concern; hentai already searches the adult index.
  if (!dry && nsfwMode !== 'hentai') {
    const ranked = await rankAccept(merged, target, DEFAULT_SETTINGS)
    if (ranked.accepted.filter((a) => !a.seadex).length === 0) {
      const seen = new Set(merged.map((it) => String(it.infoHash || it.guid || it.title).toLowerCase()))
      /** @type {any[]} */
      const foreign = []
      for (const { q, role } of buildLanguageFallbackQueries(target, specs)) {
        try {
          if (gapMs) await sleep(gapMs)
          const rows = await searchNyaa(q, { category: '1_0', domain })
          let added = 0
          for (const it of rows) {
            const key = String(it.infoHash || it.guid || it.title).toLowerCase()
            if (seen.has(key)) continue
            seen.add(key)
            foreign.push({
              ...it,
              fallbackLanguage: true,
              languageLabel: releaseLanguageLabel(it.title)
            })
            added++
          }
          queryHits.push({ q, role: role || 'lang_fallback', count: rows.length })
          if (added) console.log(`  lang-fallback +${added} from ${role || 'fallback'}`)
        } catch (e) {
          console.warn(`  lang-fallback fail: ${e.message}`)
        }
      }
      merged = merged.concat(foreign)
    }
  }

  // Cascade parity: parent-stem last resort, on a completely empty result only. A long
  // AniList title is often longer than anything the scene typed — nobody uploads
  // `Douluo Dalu: Ayin Fuhuo`, they upload `Douluo Dalu` with the entry inside a pack.
  if (!dry && merged.length === 0) {
    for (const stem of parentSearchStems(target.titles || []).slice(0, MAX_PARENT_STEM_QUERIES)) {
      try {
        if (gapMs) await sleep(gapMs)
        const q = `"${stem.replace(/"/g, '')}"`
        const rows = await searchNyaa(q, { category, domain })
        queryHits.push({ q, role: 'or_parent_stem', count: rows.length })
        if (!rows.length) continue
        console.log(`  parent-stem "${stem}" +${rows.length}`)
        merged = merged.concat(rows)
        break
      } catch (e) {
        console.warn(`  parent-stem fail: ${e.message}`)
      }
    }
  }

  // Cascade parity: sukebei escalation. Production re-asks the adult tracker when every
  // SFW query came back empty on a short-form entry, because AniList's `isAdult` flag is
  // the single point of failure in host routing and is routinely missing on exactly the
  // obscure OVAs that live nowhere else.
  if (!dry && nsfwMode !== 'hentai' && domain === 'nyaa.si' && SUKEBEI_ESCALATION_FORMATS.has(String(target.format || '').toUpperCase())) {
    const ranked = await rankAccept(merged, target, DEFAULT_SETTINGS)
    if (ranked.accepted.filter((a) => !a.seadex).length === 0) {
      const seen = new Set(merged.map((it) => String(it.infoHash || it.guid || it.title).toLowerCase()))
      /** @type {any[]} */
      const adult = []
      for (const spec of specs.slice(0, SUKEBEI_ESCALATION_MAX_QUERIES)) {
        try {
          if (gapMs) await sleep(gapMs)
          const rows = await searchNyaa(spec.q, { category: '1_1', domain: 'sukebei.nyaa.si' })
          let added = 0
          for (const it of rows) {
            const key = String(it.infoHash || it.guid || it.title).toLowerCase()
            if (seen.has(key)) continue
            seen.add(key)
            adult.push({ ...it, host: 'sukebei' })
            added++
          }
          queryHits.push({ q: spec.q, role: `sukebei_${spec.role || 'or'}`, count: rows.length })
          if (added) console.log(`  sukebei-escalation +${added} from ${spec.role || 'or'}`)
          if (added) break
        } catch (e) {
          console.warn(`  sukebei-escalation fail: ${e.message}`)
        }
      }
      merged = merged.concat(adult)
    }
  }

  return { items: merged, queryHits, stoppedAt }
}

// Precision rules live in ./precision-rules.mjs so this probe and precision-bench.mjs share
// one definition. A private second copy is how the AnimeTosho row mapper here drifted from
// production and reported zero rows on 9,454 consecutive probes.

async function rankAccept (items, target, settings) {
  // The app's own relaxation, called rather than restated — a probe built on a lookalike
  // measures the lookalike. Untrusted and remakes are additionally allowed because this
  // measures *coverage*: a release the app would decline to auto-download is still a
  // release the search found.
  const acceptSettings = { ...rankingSettings(settings), allowUntrustedDownloads: true, allowRemake: true }
  const acceptTarget = rankingTarget(target)
  /** @type {Array<{ title: string, group: string, seadex: boolean, episode: number, trusted: boolean, seeders: number, resolution: string }>} */
  const accepted = []
  /** @type {Array<{ title: string, reason: string }>} */
  const rejects = []

  for (const item of items) {
    const parsed = await parseReleaseTitle(item.title)
    const resolved = await resolveReleaseToTarget(parsed, target, {
      seadex: !!item.seadex,
      host: item.host,
      episodeAddressed: !!item.episodeAddressed,
      releaseTitle: item.title
    })
    if (!resolved.ok) {
      if (rejects.length < 12) rejects.push({ title: item.title, reason: resolved.reason })
      continue
    }
    const parsedForFilter = {
      animeTitle: parsed.animeTitle,
      episodeNumber: resolved.episode,
      releaseGroup: parsed.releaseGroup,
      videoResolution: parsed.videoResolution
    }
    // `episodeResolved` because the row cleared `resolveReleaseToTarget` two lines up.
    // Without it this probe applies a stricter episode rule than the app and under-reports
    // coverage on targets using the absolute / offset numbering overrides.
    const verdict = acceptCandidate(item, parsedForFilter, acceptTarget, acceptSettings, { episodeResolved: true })
    if (!verdict.ok) {
      if (rejects.length < 12) rejects.push({ title: item.title, reason: verdict.reason })
      continue
    }
    const group = String(parsed.releaseGroup || item.releaseGroup || '').trim()
    accepted.push({
      title: item.title,
      group,
      seadex: !!item.seadex,
      episode: resolved.episode,
      // Pack-ness comes from the parse, never from the title text. A regex over the
      // title reads "Psycho-Pass 2 - 01" as the range 2–01 and books a single episode
      // as a batch, which silently drops that show's groups from the coverage count.
      isPack: parseEpisodeField(parsed.episodeNumber).single == null,
      trusted: !!item.trusted,
      seeders: item.seeders ?? null,
      resolution: String(parsed.videoResolution || '').replace(/p$/i, '') || '',
      // Bytes, because that is what the size term consumes; nyaa states a display string
      // ("1.4 GiB") and AnimeTosho a byte count, and `sizeToBytes` is the app's own reader
      // for both. The display string is kept beside it so a report can show what the
      // indexer actually said rather than re-deriving it.
      size: sizeToBytes(item.size),
      sizeText: item.size ? String(item.size) : null,
      // Torrentio states the bytes of the file it resolved, not of the torrent. Recorded so
      // a replay does not divide an already-per-episode figure by the pack's length again.
      sizeIsPerFile: !!item.sizeIsPerFile,
      date: item.pubDate ?? item.date ?? null,
      // Recorded rather than left to be recomputed downstream: it needs the *original*
      // parse, whose episode span is overwritten with the resolved episode a few lines up,
      // and a replay holding only the ledger cannot get that back.
      episodesCovered: episodesCovered({ title: item.title, parseObject: parsed }, target),
      // The release's own span, kept beside the resolved single above. `episodesCovered`
      // falls back to reading this off the row, so a replay divides a pack's bytes by the
      // episodes it really covers instead of banding the whole batch as one episode.
      episodeNumber: parsed.episodeNumber ?? null,
      host: item.host || null,
      infoHash: item.infoHash || null,
      guid: item.guid || null,
      link: item.link || null,
      episodeAddressed: !!item.episodeAddressed,
      queryRoles: item._queryRoles ? [...item._queryRoles] : [],
      sourceAnilistId: Number(item.sourceAnilistId) || null,
      sourceFiles: Array.isArray(item.sourceFiles) ? item.sourceFiles.slice() : []
    })
  }
  return { accepted, rejects }
}

/** Serialize the actual picker outcome using the same evidence shape as the accepted ledger. */
function selectedCandidateRecord (outcome, target = null) {
  if (!outcome?.ok || !outcome.item || !outcome.parsed) return null
  const item = outcome.item
  const parsed = outcome.parsed
  const matchedEpisode = Number(outcome.pick?.winner?.matchedEpisode)
  return {
    title: item.title,
    group: String(parsed.releaseGroup || item.releaseGroup || '').trim(),
    seadex: !!(item.seadex || item.seadexBest || item.host === 'seadex'),
    isPack: parseEpisodeField(parsed.episodeNumber).single == null,
    trusted: !!item.trusted,
    seeders: item.seeders ?? null,
    resolution: String(parsed.videoResolution || '').replace(/p$/i, '') || '',
    size: sizeToBytes(item.size),
    sizeText: item.size ? String(item.size) : null,
    sizeIsPerFile: !!item.sizeIsPerFile,
    date: item.pubDate ?? item.date ?? null,
    episodesCovered: episodesCovered({ title: item.title, parseObject: parsed }, target),
    episodeNumber: parsed.episodeNumber ?? null,
    host: item.host || null,
    infoHash: item.infoHash || null,
    guid: item.guid || null,
    link: item.link || null,
    episodeAddressed: !!item.episodeAddressed,
    queryRoles: item._queryRoles ? [...item._queryRoles] : [],
    sourceAnilistId: Number(item.sourceAnilistId) || null,
    sourceFiles: Array.isArray(item.sourceFiles) ? item.sourceFiles.slice() : [],
    ...(Number.isInteger(Number(item.fileIdx)) && Number(item.fileIdx) >= 0 ? { fileIdx: Number(item.fileIdx) } : {}),
    ...(item.fileIdxPath ? { fileIdxPath: String(item.fileIdxPath) } : {}),
    ...(item.fileIdxSource ? { fileIdxSource: String(item.fileIdxSource) } : {}),
    ...(Array.isArray(item.fileIdxConflict) && item.fileIdxConflict.length ? { fileIdxConflict: item.fileIdxConflict } : {}),
    kind: item.kind || 'torrent',
    matchedEpisode: Number.isFinite(matchedEpisode) && matchedEpisode > 0 ? matchedEpisode : null
  }
}

/**
 * Same Nyaa RSS items, episode/title resolve only — no acceptCandidate rank filters.
 * Baseline for "what nyaa.si returned for our queries" vs what the app accepts.
 */
async function episodeMatchOnly (items, target) {
  /** @type {Array<{ title: string, group: string, episode: number, trusted: boolean, seeders: number, resolution: string, remake: boolean }>} */
  const matched = []
  for (const item of items) {
    if (item.seadex) continue
    const parsed = await parseReleaseTitle(item.title)
    const resolved = await resolveReleaseToTarget(parsed, target, {
      seadex: false,
      host: item.host,
      releaseTitle: item.title
    })
    if (!resolved.ok) continue
    matched.push({
      title: item.title,
      group: String(parsed.releaseGroup || item.releaseGroup || '').trim(),
      episode: resolved.episode,
      trusted: !!item.trusted,
      seeders: item.seeders || 0,
      resolution: String(parsed.videoResolution || '').replace(/p$/i, '') || '',
      remake: !!item.remake
    })
  }
  return matched
}

function is1080 (row) {
  return String(row.resolution || '') === '1080' || /1080p/i.test(row.title || '')
}

/**
 * Diff app-accepted vs same-query Nyaa episode matches.
 * @param {any[]} appAccepted
 * @param {any[]} nyaaMatched
 */
function compareAppVsNyaa (appAccepted, nyaaMatched) {
  const groupsApp = groupsOf(appAccepted)
  const groupsNyaa = groupsOf(nyaaMatched)
  const groupsMissing = groupsNyaa.filter(
    (g) => !groupsApp.some((a) => a.toLowerCase() === g.toLowerCase())
  )
  const nyaaTrusted1080 = nyaaMatched.filter((r) => r.trusted && is1080(r)).length
  const appTrusted1080 = appAccepted.filter((r) => r.trusted && is1080(r) && !r.seadex).length
  const nyaa1080 = nyaaMatched.filter((r) => is1080(r)).length
  const app1080 = appAccepted.filter((r) => is1080(r) && !r.seadex).length
  return {
    groups_nyaa: groupsNyaa,
    groups_missing_vs_nyaa: groupsMissing,
    nyaa_ep_match_count: nyaaMatched.length,
    nyaa_trusted_1080: nyaaTrusted1080,
    app_trusted_1080: appTrusted1080,
    nyaa_1080: nyaa1080,
    app_1080: app1080,
    quality_gap: nyaaTrusted1080 > 0 && appTrusted1080 === 0,
    resolution_gap: nyaa1080 > 0 && app1080 === 0 && appAccepted.filter((a) => !a.seadex).length > 0
  }
}

function groupsOf (accepted) {
  return [...new Set(accepted.map((a) => a.group).filter(Boolean))].sort((a, b) => a.localeCompare(b))
}

/**
 * Which named rippers are worth asking about for this show's air year.
 * Unknown year → check all three (a wasted query beats a silent gap).
 * @param {number | null | undefined} year
 * @returns {string[]}
 */
function ripperGroupsForYear (year) {
  const y = Number(year)
  const unknown = !Number.isFinite(y) || y <= 0
  return RIPPER_PRESENCE_GROUPS
    .filter((g) => {
      if (unknown) return true
      if (g.minYear != null && y < g.minYear) return false
      if (g.maxYear != null && y > g.maxYear) return false
      return true
    })
    .map((g) => g.name)
}

/**
 * @param {string[]} groupsApp
 * @param {string} name
 */
function appAlreadyHasRipper (groupsApp, name) {
  const want = foldGroupFamily(name)
  return (groupsApp || []).some((g) => foldGroupFamily(g) === want)
}

/**
 * Nyaa query that pins one ripper group. Title phrase + group token + episode pads —
 * enough to surface `[Group] Title - 01` without relying on the production title ladder
 * that may have already missed it.
 * @param {any} target
 * @param {string} group
 */
function ripperPresenceQuery (target, group) {
  const stem = String(
    target.searchQueries?.[0] || target.displayTitle || target.title || ''
  ).replace(/["()|]/g, ' ').replace(/\s+/g, ' ').trim()
  const episodes = [
    Number(target.nextEpisode),
    Number(target.mappedEpisode),
    Number(target.absoluteEpisode),
    Number(target.tvSlotEpisode)
  ].filter((n) => Number.isFinite(n) && n > 0)
  const pads = [...new Set(episodes.flatMap((n) => [String(n).padStart(2, '0'), String(n)]))]
  if (!stem) return group
  const epClause = pads.length ? ` (${pads.join('|')})` : ''
  return `"${stem}" ${group}${epClause}`
}

/**
 * When Erai / SubsPlease / HorribleSubs did not appear in production accepts, ask Nyaa
 * for them by name.
 *
 * - `found` — the group has a release that resolves to this target → coverage gap (our
 *   normal queries never reached a release that exists).
 * - `unmatched` — Nyaa returned rows tagged with the group but none resolved → still a
 *   gap (title/episode matching failed on a real upload).
 * - `absent` — nothing from that group → they probably never released this show.
 *
 * Skipped on sukebei: these three are SFW Nyaa groups and will not be there.
 *
 * @param {any} target
 * @param {any} settings
 * @param {string[]} groupsApp
 * @param {{ dry?: boolean, domain?: string, category?: string }} [opts]
 */
async function ripperPresenceProbe (target, settings, groupsApp, {
  dry = false,
  domain = 'nyaa.si',
  category = '1_2'
} = {}) {
  const host = String(domain || 'nyaa.si')
  const empty = {
    checked: false,
    skipped: true,
    reason: '',
    year: Number(target.year) || null,
    groups: /** @type {any[]} */ ([])
  }
  if (host.startsWith('sukebei')) {
    return { ...empty, reason: 'sukebei' }
  }

  const candidates = ripperGroupsForYear(target.year)
  const toCheck = candidates.filter((g) => !appAlreadyHasRipper(groupsApp, g))
  if (!toCheck.length) {
    return {
      checked: true,
      skipped: false,
      reason: 'already_present',
      year: Number(target.year) || null,
      groups: candidates.map((g) => ({
        group: g,
        status: 'present',
        rows: 0,
        accepted: 0,
        samples: []
      }))
    }
  }

  /** @type {any[]} */
  const groups = []
  for (const group of toCheck) {
    if (dry) {
      groups.push({ group, status: 'skipped_dry', rows: 0, accepted: 0, samples: [], query: '' })
      continue
    }
    const q = ripperPresenceQuery(target, group)
    let items = []
    try {
      await sleep(GAP_MS)
      items = await searchNyaa(q, { domain, category })
    } catch (e) {
      console.warn(`  ripper-check ${group} fail: ${e.message}`)
      groups.push({ group, status: 'error', rows: 0, accepted: 0, samples: [], query: q, error: String(e.message || e) })
      continue
    }
    // Keep only rows that actually carry this group tag — an OR hit on the title alone
    // must not count as "Erai has this show".
    const tagged = items.filter((it) => {
      const m = String(it.title || '').match(/^\[([^\]]+)\]/)
      const fromBracket = m ? foldGroup(m[1]) : ''
      const want = foldGroup(group)
      if (fromBracket && fromBracket === want) return true
      // Some feeds put the group after the title; fold the whole title for the token.
      return foldGroup(it.title || '').includes(want)
    })
    const { accepted, rejects } = await rankAccept(tagged, target, settings)
    // wrong_episode means the title matched this show — the group has it, just not the
    // probed episode (or Nyaa ranked a later ep into the feed). That is still "they
    // released this anime", which is what this check asks.
    const titleMatchedRejects = rejects.filter((r) => r.reason === 'wrong_episode')
    let status = 'absent'
    if (accepted.length || titleMatchedRejects.length) status = 'found'
    else if (tagged.length) status = 'unmatched'
    groups.push({
      group,
      status,
      rows: tagged.length,
      accepted: accepted.length,
      titleMatchedRejects: titleMatchedRejects.length,
      samples: (accepted.length ? accepted : tagged).slice(0, 3).map((a) => a.title),
      rejectReasons: [...new Set(rejects.map((r) => r.reason).filter(Boolean))].slice(0, 4),
      query: q
    })
  }

  // Groups already in production accepts — record present without re-fetching.
  for (const g of candidates) {
    if (toCheck.includes(g)) continue
    groups.push({ group: g, status: 'present', rows: 0, accepted: 0, samples: [] })
  }
  groups.sort((a, b) => String(a.group).localeCompare(String(b.group)))

  return {
    checked: true,
    skipped: false,
    reason: '',
    year: Number(target.year) || null,
    groups,
    /** Names that exist on the index but production never accepted. */
    gaps: groups.filter((g) => g.status === 'found' || g.status === 'unmatched').map((g) => g.group),
    /** Names with nothing on Nyaa under a pinned query. */
    absent: groups.filter((g) => g.status === 'absent').map((g) => g.group)
  }
}

/**
 * Classify why production found less than the reference probe did.
 *
 * Group-agnostic by construction for the reference arm: no release group is named
 * there, so a gap is a gap whichever fansub happens to sit in it. The separate
 * `ripperPresenceProbe` answers the named-group question.
 */
function classifyMiss ({
  nonSeadex,
  groupsMissing,
  referenceAccepted,
  referenceHits,
  budgetHits,
  bareStemHits,
  titleMatchedRows,
  seadexAccepted = 0,
  ripperGaps = 0
}) {
  // A named ripper exists on Nyaa and production accepted nothing → query / match gap,
  // not "the index is empty". Outranks no_index_hits so the fix loop sees an actionable
  // class instead of writing the show off.
  if (ripperGaps > 0 && nonSeadex === 0) return 'ripper_coverage_gap'
  // The reference query accepted releases production never saw → the query set,
  // not the index, is the limit.
  if (referenceAccepted > 0 && nonSeadex === 0) return 'query_gap'
  // Only a hard gap when production barely covers the episode. Missing a few
  // reference fansubs while already holding several English accepts is normal
  // variance (Yameii vs Yameii-Unofficial, dead Erai rows, etc.) — not a miss.
  if (groupsMissing.length >= 3 && nonSeadex < 3) return 'group_coverage_gap'
  // "The index has the show, just not this episode" — but only when the rows that came
  // back were actually for this show. Rows alone prove nothing: a generic one-word
  // alias can fill the whole feed with unrelated titles, which is a query bug wearing
  // an empty-index costume. `titleMatchedRows` counts rows the resolver tied to the
  // target, so a flood classifies as a query gap instead of being written off.
  if (nonSeadex === 0 && bareStemHits > 0 && titleMatchedRows > 0 && referenceAccepted === 0) {
    return 'index_empty'
  }
  if (nonSeadex === 0 && bareStemHits > 0 && titleMatchedRows === 0) return 'query_flood'
  if (nonSeadex === 0 && budgetHits === 0 && referenceHits === 0) return 'no_index_hits'
  // True SeaDex-only: SeaDex accepted something and public hosts accepted nothing.
  // The old bare `nonSeadex === 0` catch-all mislabeled ~85% of Cynd "seadex_only"
  // as SeaDex when seadexAccepted was 0 (Juubei, ACCA Specials, Tamayura Part 2, …).
  if (nonSeadex === 0 && seadexAccepted > 0) return 'seadex_only'
  // Host returned rows that never resolved — same failure mode as bare-stem flood.
  if (nonSeadex === 0 && budgetHits > 0 && titleMatchedRows === 0) return 'query_flood'
  if (nonSeadex === 0) return 'unknown'
  return null
}

/**
 * Reference probe: the same episode tokens production uses, but with the title list
 * unpruned. Production ranks and truncates its title bag; this asks what that pruning
 * cost. Anything the resolver accepts here that production missed is a query-side gap.
 *
 * One request, and it names no release group, so it cannot bias the fix loop toward
 * one fansub's naming conventions the way a per-group verification query does.
 */
async function referenceProbe (target, settings, { dry = false, domain = 'nyaa.si', category = '1_2' } = {}) {
  // Metadata titles verbatim, phrase-quoted — no createBaselineTitles, no
  // pickTitlesForOr, no locale filter. A control has to share no code with the thing it
  // audits: the Slayers article bug survived 662 entries precisely because production
  // and the old "reference" ran the same pipeline and agreed there was nothing to find.
  // Quoting is what keeps this from flooding the way an unquoted raw OR does.
  const raw = (target.rawSearchTitles || []).slice(0, 14)
  const episodes = [
    Number(target.nextEpisode),
    Number(target.mappedEpisode),
    Number(target.absoluteEpisode),
    Number(target.tvSlotEpisode)
  ].filter((n) => Number.isFinite(n) && n > 0)
  const quoted = raw
    .map((t) => '"' + String(t).replace(/["()|]/g, ' ').replace(/\s+/g, ' ').trim() + '"')
    .filter((t) => t.length > 3)
  const pads = [...new Set(episodes.map((n) => String(n).padStart(2, '0')))]
  // The independent control used to turn all fourteen raw aliases into one request. That can
  // exceed Nyaa's hard URL ceiling, making a control false-negative precisely for the aliases
  // most likely to reveal a production search gap. Split aliases without applying production's
  // title ranking or pruning; the only shared policy is the transport limit.
  const specs = chunkPhraseQueries(quoted).map((titles) => ({
    q: pads.length ? `(${titles}) (${pads.join('|')})` : titles,
    role: 'reference'
  }))
  if (!specs.length) return { queries: [], hitCount: 0, accepted: [], groups: [], samples: [] }
  const { items, queryHits } = await runQueries(specs, { dry, domain, category })
  const { accepted } = await rankAccept(items, target, settings)
  const actionable = accepted.filter((a) => !a.isPack)
  return {
    queries: queryHits,
    hitCount: actionable.length,
    accepted,
    groups: groupsOf(accepted),
    samples: (actionable.length ? actionable : accepted).slice(0, 5).map((a) => a.title)
  }
}

/**
 * When production found nothing, ask whether the show is *actually* absent or merely
 * absent **in English**.
 *
 * These are not the same failure and must not share a bucket. `no_index_hits` says
 * "give up, nothing exists". But production searches `c=1_2` (English-translated) only,
 * so a show that only ever got an Italian, Russian or Polish release reads as a total
 * miss — and it is a *fixable* one: the release exists, is downloadable, and the app
 * already has a labelled foreign-language fold to put it in. Writing those off as
 * "nothing anywhere" is how a whole class of reachable content stays invisible.
 *
 * Two places to look, both of which production can already reach:
 *   - `c=1_0` — every anime category, not just English-translated
 *   - Torrentio — aggregates trackers that carry regional releases (this is the only
 *     source that finds Micro Patrol at all, as Italian and French rips)
 *
 * A hit here means "worth investigating whether an English release exists under a
 * spelling we did not try", not "done, ship the Italian one".
 */
async function foreignReleaseProbe (target, settings, mappings, { dry = false } = {}) {
  const empty = { checked: false, foreign: 0, languages: [], groups: [], samples: [] }
  if (dry) return empty

  const titles = createBaselineTitles(rawTitlesFromTarget(target))
  const picked = pickTitlesForOr(titles, 8, { seasonHint: Number(target.seasonHint) || 1 })
  const quoted = picked
    .map((t) => '"' + String(t).replace(/["()|]/g, ' ').replace(/\s+/g, ' ').trim() + '"')
    .filter((t) => t.length > 3)

  /** @type {any[]} */
  const items = []
  if (quoted.length) {
    // Same query shape as the reference probe, but against every category rather than
    // the English-translated one — the single variable under test is the language gate.
    const specs = chunkPhraseQueries(quoted).map((q) => ({ q, role: 'foreign_reference' }))
    const foreignNyaa = await runQueries(specs, {
      dry,
      domain: 'nyaa.si',
      category: '1_0'
    })
    items.push(...foreignNyaa.items)
  }
  await sleep(GAP_MS)
  items.push(...await fetchTorrentio(mappings, {
    episode: Number(target.nextEpisode) || 1,
    mappedEpisode: target.mappedEpisode,
    season: target.seasonHint,
    movie: Number(target.latestAired) === 1 && Number(target.nextEpisode) === 1
  }))
  if (!items.length) return { ...empty, checked: true }

  // Resolve with the production oracle first: a Russian rip of the *wrong show* is
  // still a miss, and only releases that genuinely resolve to this target count.
  const { accepted } = await rankAccept(items, target, settings)
  const foreign = []
  for (const a of accepted) {
    // 1_0 rows are non-English-category by construction. Explicit tags (ITA, RAW, …)
    // win when present; untagged NanakoRaws / ToonsHub ABEMA still count — otherwise
    // Murder Mystery of the Dead audited as no_index_hits despite 19 live hits.
    const lang = detectReleaseLanguage(a.title) || 'other'
    foreign.push({ ...a, language: lang, languageLabel: releaseLanguageLabel(a.title, lang) })
  }
  return {
    checked: true,
    foreign: foreign.length,
    languages: [...new Set(foreign.map((f) => f.languageLabel))].sort(),
    groups: groupsOf(foreign),
    samples: foreign.slice(0, 5).map((f) => `[${f.languageLabel}] ${f.title}`)
  }
}

/**
 * When the only thing production accepted is a pack, ask whether a numbered single
 * actually exists on the index.
 *
 * `packOnlyOk` alone is not enough to answer that: it checks the reference probe, which
 * uses the *same* episode-token shape production already tried, so a single that only a
 * differently-shaped query can reach stays invisible and the show gets written off as
 * batch-only. This asks in the most specific single-episode form there is — the episode
 * pinned inside the phrase — and reports the groups production would have missed.
 *
 * A hit here is a search bug, not a pack: the release exists and we did not surface it.
 */
async function singleEpisodeExistsProbe (target, settings, { dry = false } = {}) {
  const titles = createBaselineTitles(rawTitlesFromTarget(target))
  const episodes = [
    Number(target.nextEpisode),
    Number(target.mappedEpisode),
    Number(target.absoluteEpisode),
    Number(target.tvSlotEpisode)
  ].filter((n) => Number.isFinite(n) && n > 0)
  const phrases = anchoredEpisodePhrases(
    pickTitlesForOr(titles, 14, { seasonHint: Number(target.seasonHint) || 1 }),
    episodes,
    Number(target.seasonHint) || 1
  )
  if (!phrases.length) return { checked: false, singles: 0, groups: [], samples: [] }
  // Chunked for the same reason the anchored role is: joining every phrase built a request
  // URL past Nyaa's refusal point, and the single-check then reported "0 singles" for the
  // busiest titles because its one query was refused rather than because none exist.
  const { items } = await runQueries(
    chunkPhraseQueries(phrases).map((q) => ({ q, role: 'single_check' })), { dry })
  const { accepted } = await rankAccept(items, target, settings)
  const singles = accepted.filter((a) => !a.isPack)
  return {
    checked: true,
    singles: singles.length,
    groups: groupsOf(singles),
    samples: singles.slice(0, 5).map((a) => a.title)
  }
}

/**
 * Full probe for one library entry.
 */
async function probeEntry (entry, { dry = false, resolveMedia = null, progressDir = null } = {}) {
  // AniList release status — not the user's list status. A show that has not come out
  // yet, or was cancelled in production, cannot have a torrent. Scoring them as misses
  // just recreates the same noise every run (Zero Seiki, Megazone 23 SIN/XI, Nidome…).
  let mediaStatus = String(entry.mediaStatus || '').toUpperCase()
  if (!mediaStatus && !dry && entry.id) {
    try {
      // Old library exports predate mediaStatus — fill from AniList (rate-limited).
      const json = await anilistGraphql(
        'query ($id: Int) { Media(id: $id, type: ANIME) { status } }',
        { id: entry.id },
        { quiet: true }
      )
      mediaStatus = String(json?.data?.Media?.status || '').toUpperCase()
      entry.mediaStatus = mediaStatus || null
    } catch (_) {}
  }
  if (mediaStatus === 'NOT_YET_RELEASED' || mediaStatus === 'CANCELLED') {
    const status = mediaStatus === 'CANCELLED' ? 'cancelled' : 'not_yet_released'
    console.log(`CHECK ${entry.id} ${entry.title?.romaji || entry.id} SKIP ${status}`)
    console.log(`\n▶ ${entry.id} · ${entry.title?.romaji || entry.id} · ${status} (AniList ${mediaStatus}) — skipped`)
    return {
      id: entry.id,
      benchmarkScope: BENCHMARK_SCOPE,
      title: entry.title?.romaji || entry.title?.english || String(entry.id),
      english: entry.title?.english || null,
      listStatus: entry.listStatus,
      mediaStatus,
      progress: entry.progress || 0,
      episode: probeEpisode(entry),
      status,
      missClass: status,
      officialUpload: null,
      nonSeadexCount: 0,
      englishAcceptedCount: 0,
      foreignAcceptedCount: 0,
      acceptedSample: [],
      referenceSample: [],
      rejectSample: [],
      groups_app: [],
      groups_reference: [],
      groups_missing_from_app: [],
      probedAt: new Date().toISOString()
    }
  }

  const episode = probeEpisode(entry)
  const mappings = dry ? null : await fetchAniMappings(entry.id)
  const nsfwMode = classifyNsfwMode(
    { isAdult: !!entry.isAdult, genres: entry.genres || [] },
    { adult: DEFAULT_SETTINGS.adult || 'hentai' }
  ) || 'sfw'
  const trackerDomain = nsfwMode === 'hentai' ? 'sukebei.nyaa.si' : 'nyaa.si'
  const trackerCategory = nsfwMode === 'hentai' ? '1_1' : '1_2'
  // SeaDex / AT / Torrentio are SFW id hosts — skip for genre-Hentai (hostsFor parity).
  const seadexItems = dry || nsfwMode === 'hentai' ? [] : await fetchSeadex(entry.id)

  // Parent ani.zip metadata distinguishes extras with otherwise silent names: the One Punch
  // Man OVA belongs to its S1 parent, whereas Kaguya's OVA belongs to its S2 parent. Keep the
  // fetch conditional and the derived fact separate so the benchmark mirrors production
  // without turning a missing parent map into a guessed season.
  const extrasParent = !dry && !resolveSeasonHint(entry, mappings, episode)
    ? extrasParentMedia(entry)
    : null
  let parentMappings = null
  if (extrasParent?.id) parentMappings = await fetchAniMappings(extrasParent.id)

  const budgetTarget = buildTarget(entry, mappings, episode, {
    expand: false,
    resolveMedia,
    parentMappings
  })
  const anidbEid = anidbEidFromMappings(mappings, episode)

  // Production path mirrors cascade: baseline OR escalate (1–2 HTTP).
  const orSpecs = buildBaselineOrSearchSpecs(budgetTarget, {
    includeAbsolute: true
  })
  const budgetSpecs = orSpecs

  console.log(`CHECK ${entry.id} ${budgetTarget.displayTitle} ep ${episode}`)
  console.log(`\n▶ ${entry.id} · ${budgetTarget.displayTitle} · ep ${episode} · ${entry.listStatus}`)
  if (nsfwMode !== 'sfw') console.log(`  nsfwMode=${nsfwMode} tracker=${trackerDomain}`)
  console.log(`  stems(budget): ${budgetTarget.searchQueries.join(' | ')}`)
  console.log(`  queries(OR): ${orSpecs.map((s) => s.q).join(' | ')}`)
  if (anidbEid && nsfwMode !== 'hentai') console.log(`  animetosho eid=${anidbEid} aid=${budgetTarget.anidbAid || '—'}`)

  const budgetRun = await runOrEscalate(orSpecs, budgetTarget, {
    dry,
    domain: trackerDomain,
    category: trackerCategory,
    nsfwMode
  })
  if (budgetRun.stoppedAt) console.log(`  OR stopped at ${budgetRun.stoppedAt}`)
  const tosho = dry || nsfwMode === 'hentai'
    ? { items: [], eidRows: [], aidRows: [], archiveRows: [] }
    : await fetchAnimetoshoByIds(budgetTarget, episode)
  const toshoItems = tosho.items
  const torrentioItems = dry || nsfwMode === 'hentai' ? [] : await fetchTorrentio(mappings, {
    episode,
    mappedEpisode: budgetTarget.mappedEpisode,
    season: budgetTarget.seasonHint,
    movie: Number(budgetTarget.latestAired) === 1 && Number(episode) === 1
  })
  if (torrentioItems.length) console.log(`  torrentio rows=${torrentioItems.length}`)
  // Tag SeaDex separately (not counted as Nyaa success)
  const seadexNyaaShaped = seadexItems.flatMap((row) => {
    const trs = row.expand?.trs || []
    return trs.map((tr) => {
      const fileName = tr.files?.[0]?.name || tr.torrentFiles?.[0]?.name || `SeaDex al${entry.id}`
      return {
        title: fileName,
        infoHash: tr.infoHash || tr.infohash || '',
        link: '',
        guid: tr.infoHash || `${entry.id}:${fileName}`,
        pubDate: '',
        seeders: 0,
        trusted: true,
        remake: false,
        size: '',
        kind: 'torrent',
        host: 'seadex',
        seadex: true,
        releaseGroup: tr.releaseGroup || '',
        sourceAnilistId: entry.id,
        sourceFiles: (tr.files || tr.torrentFiles || []).map((file) => file?.name || file?.path).filter(Boolean)
      }
    })
  }).slice(0, 5)

  // Prefer actual file names from SeaDex when present
  const seadexNamed = []
  for (const row of seadexItems) {
    const trs = row.expand?.trs || []
    for (const tr of trs) {
      const files = tr.files || []
      for (const f of files.slice(0, 3)) {
        const name = f.name || f.path
        if (!name) continue
        seadexNamed.push({
          title: name,
          infoHash: tr.infoHash || '',
          link: '',
          guid: `${tr.infoHash || ''}:${name}`,
          pubDate: '',
          seeders: 0,
          trusted: true,
          remake: false,
          size: '',
          kind: 'torrent',
          host: 'seadex',
          seadex: true,
          releaseGroup: tr.releaseGroup || '',
          sourceAnilistId: entry.id,
          sourceFiles: (tr.files || tr.torrentFiles || []).map((file) => file?.name || file?.path).filter(Boolean)
        })
      }
    }
  }

  const cheapRanked = await rankAccept(budgetRun.items, budgetTarget, DEFAULT_SETTINGS)
  const toshoRanked = await rankAccept(toshoItems, budgetTarget, DEFAULT_SETTINGS)
  const torrentioRanked = await rankAccept(torrentioItems, budgetTarget, DEFAULT_SETTINGS)

  // Wave E, on the same terms the app escalates to it: not "no rows came back" but
  // "nothing usable came back". Gating on rows was wrong in exactly the case that
  // matters — a one-word title floods Nyaa with 200 unrelated rows, none of which
  // resolve, and the harness would count that as coverage and never ask the hosts that
  // actually have the file. Skipping these entirely is what made the harness overstate
  // the app's blindness: it reported "nothing exists on any index" for entries the app's
  // own extended search reaches, and each verdict had to be taken back by hand
  // (Combattler V and Ojii-san no Lamp on Tokyo Toshokan, Gintama: Dai Hanseikai and
  // Lupin III 3DCG in TsukiHime's text search).
  const fastAccepted =
    cheapRanked.accepted.length + toshoRanked.accepted.length + torrentioRanked.accepted.length
  const extendedItems = dry || fastAccepted > 0
    ? []
    : [
        // Two stems, matching `cascadeSearch`: the first is not always the show's name.
        ...await fetchTokyoTosho(budgetTarget.searchQueries?.[0] || budgetTarget.displayTitle),
        ...await fetchTokyoTosho(budgetTarget.searchQueries?.[1] || ''),
        ...await fetchTsukihime(tsukihimeRequestLadder(
          { ...budgetTarget, anilistId: entry.id, anidbAid: mappings?.mappings?.anidb_id ?? undefined },
          { ep: episode, nsfwMode }
        ))
      ]
  if (extendedItems.length) console.log(`  extended (tokyotosho+tsukihime) rows=${extendedItems.length}`)
  const extendedRanked = await rankAccept(extendedItems, budgetTarget, DEFAULT_SETTINGS)
  const seadexRanked = await rankAccept(seadexNamed.length ? seadexNamed : seadexNyaaShaped, budgetTarget, DEFAULT_SETTINGS)

  // Record the real picker outcome over the same frozen candidate pool. The broader
  // accepted ledger still matters (modal users can choose any row), but this makes the
  // benchmark answer the narrower question "what would this policy actually select?".
  const pickerItems = mergeHostRows(
    mergeHostRows(
      mergeHostRows(budgetRun.items || [], toshoItems),
      torrentioItems
    ),
    mergeHostRows(extendedItems, seadexNamed.length ? seadexNamed : seadexNyaaShaped)
  )
  let productionSelection
  try {
    const pick = await pickAcceptableRelease(pickerItems, budgetTarget, DEFAULT_SETTINGS, {})
    const selected = selectedCandidateRecord(pick, budgetTarget)
    // Title-level acceptance is only the first gate. For the one release production would
    // actually queue, parse its .torrent and replay the worker's file selection before the
    // report is allowed to call it a user-delivery match.
    const selectedFileVerification = selected
      ? await verifySelectedTorrentFiles(selected, budgetTarget, { dry, progressDir })
      : null
    productionSelection = {
      picker: 'pickAcceptableRelease',
      policy: 'DEFAULT_SETTINGS',
      ok: !!pick.ok,
      reason: pick.ok ? null : pick.reason || 'no_result',
      selected,
      pick: pick.pick || null,
      selectedFileManifestAvailable: !!selectedFileVerification?.manifest,
      verification: selected ? verifyBenchmarkCandidate(selected, budgetTarget) : null,
      selectedFileVerification
    }
  } catch (error) {
    productionSelection = {
      picker: 'pickAcceptableRelease',
      policy: 'DEFAULT_SETTINGS',
      ok: false,
      reason: 'picker_error',
      error: String(error?.message || error),
      selected: null,
      pick: null,
      selectedFileManifestAvailable: false,
      verification: null,
      selectedFileVerification: null
    }
    console.warn(`  PICK VERIFY ERROR: ${productionSelection.error}`)
  }

  if (!dry) await sleep(GAP_MS)
  // Coverage reference: one maximally permissive, group-agnostic query.
  const reference = await referenceProbe(budgetTarget, DEFAULT_SETTINGS, {
    dry,
    domain: trackerDomain,
    category: trackerCategory
  })
  const referenceAccepted = reference.hitCount

  // Wave A (AnimeTosho + Torrentio) + OR Nyaa + wave E — the production cascade.
  const waveAPlusCheap = {
    accepted: [...toshoRanked.accepted, ...torrentioRanked.accepted, ...cheapRanked.accepted, ...extendedRanked.accepted],
    rejects: [...toshoRanked.rejects, ...torrentioRanked.rejects, ...cheapRanked.rejects, ...extendedRanked.rejects]
  }
  const appRanked = waveAPlusCheap
  const budgetRanked = appRanked

  // Coverage counts packs. A batch used to be excluded as "a different kind of
  // release", which was true when taking one meant downloading a whole season — the
  // download path now selects only the wanted episode's files out of a pack, so a group
  // that ships batches covers this episode exactly as well as one that ships singles.
  // Excluding them was scoring the app on delivery format instead of on coverage.
  const precision = precisionViolations(budgetRanked.accepted, budgetTarget)
  // A second, deliberately narrower oracle. It does not use the production resolver or the
  // expanded title pool that admitted the rows above. Every accepted row is retained below,
  // so this is evidence that can be audited after the run rather than an eight-row sample.
  const verification = verifyBenchmarkAccepts(budgetRanked.accepted, budgetTarget)
  if (precision.length) {
    console.log(`  PRECISION: ${precision.length} bad accept(s)`)
    for (const v of precision.slice(0, 4)) {
      console.log(`    ${v.kind} got=${v.got} want=${v.want} | ${String(v.title).slice(0, 74)}`)
    }
  }
  if (verification.entryVerdict !== 'confirmed_clean' && budgetRanked.accepted.length) {
    console.log(
      `  VERIFY: ${verification.entryVerdict}` +
      ` verified=${verification.counts.verified} ambiguous=${verification.counts.ambiguous}` +
      ` contradicted=${verification.counts.contradicted}`
    )
  }
  const groupsApp = groupsOf(budgetRanked.accepted)
  const referenceForCoverage = reference.accepted
  const groupsReference = groupsOf(referenceForCoverage)
  const groupsMissing = groupsReference.filter(
    (g) => !groupsApp.some((a) => a.toLowerCase() === g.toLowerCase())
  )

  // Named ripper check: when Erai / SP / HS are missing from production accepts, ask
  // Nyaa for them by name. A hit is a coverage gap; silence means they likely never
  // released this title.
  const ripperCheck = await ripperPresenceProbe(budgetTarget, DEFAULT_SETTINGS, groupsApp, {
    dry,
    domain: trackerDomain,
    category: trackerCategory
  })
  if (ripperCheck.checked && !ripperCheck.skipped) {
    for (const g of ripperCheck.groups) {
      if (g.status === 'present') continue
      const tag = g.status === 'found'
        ? 'GAP'
        : g.status === 'unmatched'
          ? 'UNMATCHED'
          : g.status === 'absent'
            ? 'absent'
            : g.status
      console.log(
        `  ripper ${g.group}: ${tag}` +
          `${g.rows ? ` rows=${g.rows}` : ''}` +
          `${g.accepted ? ` accepted=${g.accepted}` : ''}` +
          `${g.rejectReasons?.length ? ` rejects=[${g.rejectReasons.join(',')}]` : ''}`
      )
      for (const s of (g.samples || []).slice(0, 2)) console.log(`    ${String(s).slice(0, 110)}`)
    }
  }

  // Anything accepted clears the ≥1 hit bar, pack or not.
  const nonSeadex = budgetRanked.accepted.filter((a) => !a.seadex).length
  const packBudget = budgetRanked.accepted.filter((a) => !a.seadex && a.isPack).length
  const singleBudget = nonSeadex - packBudget
  // SeaDex-only when nothing else (including packs) matched via Nyaa budget
  const seadexOnly = nonSeadex === 0 && seadexRanked.accepted.length > 0

  const groupsMissingForGap = groupsMissing

  // Packs now satisfy the target, so this is no longer a pass/fail question — it is a
  // download-size diagnostic. When a pack is all we got, ask whether a single existed
  // that we failed to surface: taking the pack still works, but reaching for a whole
  // season when one episode was sitting there points at a query gap worth seeing.
  const packOnlyCandidate = singleBudget === 0 && packBudget >= 1
  const singleCheck = packOnlyCandidate
    ? await singleEpisodeExistsProbe(budgetTarget, DEFAULT_SETTINGS, { dry })
    : { checked: false, singles: 0, groups: [], samples: [] }
  if (singleCheck.checked) {
    console.log(
      `  pack-only → single check: ${singleCheck.singles} single(s)` +
        `${singleCheck.groups.length ? ` groups=[${singleCheck.groups.join(', ')}]` : ''}`
    )
    for (const s of singleCheck.samples) console.log(`    single: ${s}`)
  }
  // A pack is a valid answer on its own now — it clears `nonSeadex` like anything else,
  // so this only still exists to keep the miss classifier from calling a pack-only
  // result a gap.
  const packOnlyOk = packOnlyCandidate && singleCheck.singles === 0

  const bareStemHits = (budgetRun.queryHits || [])
    .filter((h) => h.role === 'bare_stem' || h.role === 'or_bare')
    .reduce((n, h) => n + (h.count || 0), 0)

  // Same-query Nyaa baseline (episode-matched, no acceptCandidate) vs app accepts
  const appItems = budgetRun.items || []
  const nyaaMatched = dry ? [] : await episodeMatchOnly(appItems, budgetTarget)
  const nyaaCmp = compareAppVsNyaa(
    budgetRanked.accepted.filter((a) => !a.seadex),
    nyaaMatched
  )
  // Nyaa returned episode-matching rows that accept/rank threw away → filter gap.
  const nyaaFilterGap = nyaaCmp.groups_missing_vs_nyaa.length > 0 && nonSeadex === 0

  // The single exists and production shipped only a pack — a search bug wearing a
  // batch-only costume. Named separately so it never hides inside a generic gap.
  const packOnlySingleExists = packOnlyCandidate && singleCheck.singles > 0

  const missClass = packOnlyOk
    ? null
    : packOnlySingleExists
      ? 'pack_only_single_exists'
      : classifyMiss({
        nonSeadex,
        groupsMissing: groupsMissingForGap,
        referenceAccepted,
        referenceHits: reference.queries.reduce((n, h) => n + (h.count || 0), 0),
        budgetHits: budgetRun.items.length,
        bareStemHits,
        titleMatchedRows: nyaaMatched.length,
        seadexAccepted: seadexRanked.accepted.length,
        ripperGaps: (ripperCheck.gaps || []).length
      }) || (nyaaFilterGap || (nyaaCmp.quality_gap && nonSeadex === 0) ? 'nyaa_filter_gap' : null)

  // Language of what we actually accepted. Torrentio aggregates regional trackers, so
  // production can now come back holding *only* an Italian rip — which is a real,
  // downloadable release and genuinely better than nothing, but it is not the English
  // one the user asked for. Counting it as a pass hides the gap; counting it as a total
  // miss throws away a working download. It gets its own class.
  const nonSeadexAccepted = budgetRanked.accepted.filter((a) => !a.seadex)
  const foreignAccepted = nonSeadexAccepted
    .map((a) => ({ a, lang: detectReleaseLanguage(a.title) }))
    .filter((x) => x.lang && x.lang !== 'raw')
  const englishAccepted = nonSeadex - foreignAccepted.length
  // Only chase further when production held nothing at all — if it already found an
  // English release there is no gap, and the extra requests would be pure cost.
  const discovered = nonSeadex === 0 && !packOnlyOk
    ? await foreignReleaseProbe(budgetTarget, DEFAULT_SETTINGS, mappings, { dry })
    : { checked: false, foreign: 0, languages: [], groups: [], samples: [] }

  const heldForeign = englishAccepted === 0 && foreignAccepted.length > 0
  const foreignCheck = heldForeign
    ? {
        checked: true,
        source: 'accepted',
        foreign: foreignAccepted.length,
        languages: [...new Set(foreignAccepted.map((x) => releaseLanguageLabel(x.a.title)))].sort(),
        groups: groupsOf(foreignAccepted.map((x) => x.a)),
        samples: foreignAccepted.slice(0, 5).map((x) => `[${releaseLanguageLabel(x.a.title)}] ${x.a.title}`)
      }
    : { ...discovered, source: discovered.checked ? 'probe' : null }

  if (foreignCheck.foreign) {
    console.log(
      `  FOREIGN-ONLY (${foreignCheck.source}): ${foreignCheck.foreign} release(s) in ` +
        `${foreignCheck.languages.join(', ')} — no English release found; worth rechecking spellings` +
        `${foreignCheck.groups.length ? ` groups=[${foreignCheck.groups.join(', ')}]` : ''}`
    )
    for (const s of foreignCheck.samples) console.log(`    ${s.slice(0, 110)}`)
  }

  // Group-gap pass must match classifyMiss: ≥3 accepts already clear coverage.
  // The old `groupsMissing < 3` hard fail marked takt op.Destiny (26 English
  // accepts) as `miss`/`unknown` because reference listed Erai/Yameii/etc.
  const groupCoverageGap = groupsMissingForGap.length >= 3 && nonSeadex < 3
  // A named ripper on the index that production never accepted is a coverage miss
  // even when some other fansub already cleared the ≥1 bar — the point of the check
  // is specifically those three groups. Only fail the entry when production found
  // *nothing*; otherwise it stays a diagnostic on an otherwise-ok row.
  const ripperCoverageGap = (ripperCheck.gaps || []).length > 0 && nonSeadex === 0
  // Language gate matches pick.js: when English-translated is empty, RAW / any
  // language that resolved is an approved answer (Murder Mystery, Watanuki, …).
  const languageFallbackOk =
    nonSeadexAccepted.some((a) => a.fallbackLanguage) ||
    (englishAccepted === 0 && nonSeadex >= 1)
  // quality_gap (trusted-1080 on Nyaa but not in app accepts) is a filter *preference*
  // diagnostic, not a coverage miss — AoT OVA / WIXOSS Specials had 10–63 downloadable
  // accepts and were wrongly failed solely because trusted groups were missing.
  const passed =
    (englishAccepted >= 1 || packOnlyOk || languageFallbackOk) &&
    !nyaaFilterGap &&
    !groupCoverageGap &&
    !ripperCoverageGap

  // Special: seadex_only is a fail even if no group gap
  const ok = (passed && !seadexOnly) || packOnlyOk || languageFallbackOk
  // Episode not on index yet (show resolves, target ep missing) → terminal, not a fix loop
  const terminalEmpty = missClass === 'index_empty'
  // No host has this because no host ever will: a one-minute commercial, a two-minute web
  // short. The studio's own upload is the distribution and AniList carries the link, so
  // the entry is watchable and there is no query or ranking change that could ever "fix"
  // it. Left as a miss it is indistinguishable from a real coverage failure and comes
  // back on the list every run — 17 of the 36 standing misses on the JaPawn library were
  // this. Only claimed when nothing was found, so it can never mask one.
  const officialUpload = !ok && nonSeadex === 0
    ? await confirmOfficialUpload(entry, { lastResort: true })
    : null
  const status = ok
    ? 'ok'
    : (officialUpload ? 'official_upload' : (terminalEmpty ? 'index_empty' : 'miss'))

  const result = {
    id: entry.id,
    benchmarkScope: BENCHMARK_SCOPE,
    benchmarkPolicy: {
      mode: 'modal_discovery_relaxed',
      allowUntrustedDownloads: true,
      allowRemake: true,
      probeEpisodePolicy: 'episode_one_only'
    },
    targetSnapshot: benchmarkTargetSnapshot(budgetTarget, mappings, parentMappings, {
      entry,
      resolveMedia
    }),
    title: budgetTarget.displayTitle,
    english: entry.title?.english || null,
    native: entry.title?.native || null,
    format: entry.format || null,
    mediaStatus: entry.mediaStatus || entry.status || null,
    seasonYear: entry.seasonYear ?? entry.startDate?.year ?? null,
    episodes: entry.episodes ?? null,
    duration: entry.duration ?? null,
    listStatus: entry.listStatus,
    progress: entry.progress || 0,
    episode,
    seasonHint: budgetTarget.seasonHint ?? null,
    absoluteEpisode: budgetTarget.absoluteEpisode ?? null,
    mappingTitles: budgetTarget.mappingTitles,
    searchPriority: budgetTarget.searchPriority,
    stemsBudget: budgetTarget.searchQueries,
    queriesBudget: budgetSpecs.map((s) => ({ q: s.q, role: s.role })),
    queryPayloadSha256: sha256(JSON.stringify(budgetSpecs.map((s) => ({ q: s.q, role: s.role })))),
    budgetQueryHits: budgetRun.queryHits,
    nonSeadexCount: nonSeadex,
    englishAcceptedCount: englishAccepted,
    foreignAcceptedCount: foreignAccepted.length,
    // The video id, not just the verdict — so a spot check is one URL away rather than a
    // re-query, and a wrong classification can be seen rather than argued about.
    officialUpload,
    // Which host supplied how many raw rows, plus whether a degraded host was skipped.
    // Without this, "was Torrentio contributing when this entry ran?" is unanswerable
    // from the results and has to be reconstructed from log timestamps.
    hostRows: {
      nyaa: (budgetRun.items || []).length,
      animetosho: toshoItems.length,
      animetoshoEid: tosho.eidRows.length,
      animetoshoAid: tosho.aidRows.length,
      animetoshoArchive: tosho.archiveRows.length,
      torrentio: torrentioItems.length,
      extended: extendedItems.length,
      seadex: seadexItems.length
    },
    // True whenever this entry did not get to ask Torrentio — the marker for the
    // re-probe pass once the host is healthy again.
    torrentioSkipped: (torrentioBreaker.disabled || torrentioBreaker.open) && torrentioItems.length === 0,
    seadexAccepted: seadexRanked.accepted.length,
    seadexOnly,
    productionSelection,
    // The full ledger is the evidence set. `acceptedSample` stays only for lightweight
    // progress pages and must never be treated as an oracle input.
    acceptedLedger: budgetRanked.accepted,
    // Every rejection, not the first eight. A coverage number is a claim about what was
    // turned away as much as what was taken, and "why was this release not used" is the
    // question a reviewer actually arrives with. At roughly eighty bytes a row this costs
    // single-digit kilobytes on an entry with a busy swarm.
    rejectLedger: budgetRanked.rejects,
    verification,
    acceptedSample: budgetRanked.accepted.slice(0, 8),
    referenceSample: reference.accepted.slice(0, 8),
    rejectSample: budgetRanked.rejects.slice(0, 8),
    groups_app: groupsApp,
    groups_reference: groupsReference,
    groups_missing_from_app: groupsMissingForGap,
    nyaaCompare: nyaaCmp,
    precision,
    precisionBad: precision.length,
    singleCheck,
    foreignCheck,
    ripperCheck,
    reference,
    // `ripper_coverage_gap` and `foreign_only` both outrank `no_index_hits`: both mean
    // production found nothing, but each is a lead rather than a dead end. Ripper gaps
    // win when present — an English SubsPlease row we failed to query is more actionable
    // than a regional fallback.
    missClass: ok
      ? null
      : ((ripperCheck.gaps || []).length > 0 && nonSeadex === 0
          ? 'ripper_coverage_gap'
          : (foreignCheck.foreign > 0
              ? 'foreign_only'
              : (missClass || (nonSeadex === 0 ? (seadexOnly ? 'seadex_only' : 'no_index_hits') : 'unknown')))),
    status,
    probedAt: new Date().toISOString()
  }

  console.log(
    `  nonSeaDex=${nonSeadex} (single=${singleBudget} pack=${packBudget}` +
      `${foreignAccepted.length ? ` foreign=${foreignAccepted.length}` : ''})` +
      ` seadex=${seadexRanked.accepted.length} reference=${referenceAccepted}`
  )
  console.log(`  groups_app=[${groupsApp.join(', ')}]`)
  console.log(`  groups_reference=[${groupsReference.join(', ')}]`)
  console.log(
    `  nyaa_ep=${nyaaCmp.nyaa_ep_match_count} app1080=${nyaaCmp.app_1080}/${nyaaCmp.nyaa_1080}` +
      ` trusted1080=${nyaaCmp.app_trusted_1080}/${nyaaCmp.nyaa_trusted_1080}` +
      ` nyaa_missing_groups=[${nyaaCmp.groups_missing_vs_nyaa.slice(0, 8).join(', ')}${nyaaCmp.groups_missing_vs_nyaa.length > 8 ? ' …' : ''}]`
  )
  console.log(`  missing=[${groupsMissingForGap.join(', ')}] miss=${result.missClass || '—'} → ${result.status}`)

  return result
}

function loadCatalog (progressDir) {
  const p = path.join(progressDir, 'catalog.json')
  if (!fs.existsSync(p)) return { entries: {}, updatedAt: null }
  return JSON.parse(fs.readFileSync(p, 'utf8'))
}

function saveCatalog (progressDir, catalog) {
  catalog.updatedAt = new Date().toISOString()
  fs.mkdirSync(progressDir, { recursive: true })
  fs.writeFileSync(path.join(progressDir, 'catalog.json'), JSON.stringify(catalog, null, 2))
}

function appendJsonl (progressDir, row) {
  fs.mkdirSync(progressDir, { recursive: true })
  fs.appendFileSync(path.join(progressDir, 'entries.jsonl'), JSON.stringify(row) + '\n')
}

function entryTerminal (rec) {
  if (!rec) return false
  // miss is terminal for catalog progress (probe-all must advance; fix loop re-probes by id)
  return ['ok', 'fixed', 'miss', 'no_safe_rule', 'index_empty', 'official_upload', 'skipped', 'not_yet_released', 'cancelled'].includes(rec.status)
}

function writeProgressMd (progressDir, library, catalog) {
  const entries = library.entries || []
  const rows = entries.map((e) => catalog.entries[String(e.id)] || null)
  const counts = {
    total: entries.length,
    ok: 0,
    fixed: 0,
    miss: 0,
    pending: 0,
    no_safe_rule: 0,
    index_empty: 0,
    official_upload: 0,
    not_yet_released: 0,
    cancelled: 0,
    skipped: 0,
    query_gap: 0,
    group_coverage_gap: 0,
    ripper_coverage_gap: 0
  }
  /** @type {Record<string, number>} */
  const missingGroupFreq = {}
  /** @type {Record<string, number>} */
  const missTaxonomy = {}
  /** @type {Record<string, { found: number, unmatched: number, absent: number }>} */
  const ripperStats = {
    'Erai-raws': { found: 0, unmatched: 0, absent: 0 },
    HorribleSubs: { found: 0, unmatched: 0, absent: 0 },
    SubsPlease: { found: 0, unmatched: 0, absent: 0 }
  }

  for (const r of rows) {
    if (!r) { counts.pending++; continue }
    if (counts[r.status] != null) counts[r.status]++
    else if (r.status === 'ok' || r.status === 'fixed') counts[r.status]++
    else if (r.status === 'miss') counts.miss++
    else counts.pending++
    if (r.missClass === 'group_coverage_gap') counts.group_coverage_gap++
    if (r.missClass === 'query_gap') counts.query_gap++
    if (r.missClass === 'ripper_coverage_gap') counts.ripper_coverage_gap++
    if (r.missClass) missTaxonomy[r.missClass] = (missTaxonomy[r.missClass] || 0) + 1
    for (const g of r.groups_missing_from_app || []) {
      missingGroupFreq[g] = (missingGroupFreq[g] || 0) + 1
    }
    for (const g of r.ripperCheck?.groups || []) {
      const bucket = ripperStats[g.group]
      if (!bucket) continue
      if (g.status === 'found') bucket.found++
      else if (g.status === 'unmatched') bucket.unmatched++
      else if (g.status === 'absent') bucket.absent++
    }
  }

  const terminal = entries.filter((e) => entryTerminal(catalog.entries[String(e.id)])).length
  const lines = []
  lines.push('# Library search audit — PROGRESS')
  lines.push('')
  lines.push(`Updated: ${new Date().toISOString()}`)
  lines.push(`Library: ${entries.length} TV · terminal ${terminal}/${entries.length}`)
  lines.push(`Seed: ${SEED_ID} (Kanojo Okarishimasu 3rd Season)`)
  lines.push('')
  lines.push('## Counts')
  lines.push('')
  lines.push('| metric | n |')
  lines.push('|---|---|')
  for (const [k, v] of Object.entries(counts)) {
    lines.push(`| ${k} | ${v} |`)
  }
  lines.push('')
  lines.push('## Miss taxonomy')
  lines.push('')
  if (!Object.keys(missTaxonomy).length) lines.push('_none yet_')
  else {
    lines.push('| class | n |')
    lines.push('|---|---|')
    for (const [k, v] of Object.entries(missTaxonomy).sort((a, b) => b[1] - a[1])) {
      lines.push(`| ${k} | ${v} |`)
    }
  }
  lines.push('')
  lines.push('## Named ripper presence (Erai / SubsPlease / HorribleSubs)')
  lines.push('')
  lines.push('When production accepts omit a ripper, the harness searches Nyaa for that group by name.')
  lines.push('`found` / `unmatched` = coverage gap; `absent` = group probably never released the show.')
  lines.push('')
  lines.push('| group | found (gap) | unmatched (gap) | absent |')
  lines.push('|---|---|---|---|')
  for (const [g, s] of Object.entries(ripperStats)) {
    lines.push(`| ${g} | ${s.found} | ${s.unmatched} | ${s.absent} |`)
  }
  lines.push('')
  lines.push('## Recurring missing groups (expand − app)')
  lines.push('')
  const topMiss = Object.entries(missingGroupFreq).sort((a, b) => b[1] - a[1]).slice(0, 25)
  if (!topMiss.length) lines.push('_none yet_')
  else {
    lines.push('| group | times missing from app |')
    lines.push('|---|---|')
    for (const [g, n] of topMiss) lines.push(`| ${g} | ${n} |`)
  }
  lines.push('')
  lines.push('## Rules landed')
  lines.push('')
  const rules = catalog.rules || []
  if (!rules.length) lines.push('_none yet_')
  else for (const r of rules) lines.push(`- **${r.id}**: ${r.summary}`)
  lines.push('')
  lines.push('## Entries')
  lines.push('')
  lines.push('| # | id | title | list | status | miss | reference | nonSD | missing groups |')
  lines.push('|---|---|---|---|---|---|---|---|---|')
  entries.forEach((e, i) => {
    const r = catalog.entries[String(e.id)]
    const title = (r?.title || e.title?.romaji || e.title?.english || '').replace(/\|/g, '/')
    const st = r?.status || 'pending'
    const miss = r?.missClass || ''
    const ref = r?.reference ? String(r.reference.hitCount) : ''
    const nsd = r?.nonSeadexCount ?? ''
    const missG = (r?.groups_missing_from_app || []).slice(0, 5).join(', ')
    lines.push(`| ${i + 1} | ${e.id} | ${title} | ${e.listStatus} | ${st} | ${miss} | ${ref} | ${nsd} | ${missG} |`)
  })
  lines.push('')
  fs.writeFileSync(path.join(progressDir, 'PROGRESS.md'), lines.join('\n'))
}

function loadLibrary (libraryPath) {
  if (!fs.existsSync(libraryPath)) {
    throw new Error(`Library missing: ${libraryPath} (run --export first)`)
  }
  return JSON.parse(fs.readFileSync(libraryPath, 'utf8'))
}

function sha256 (value) {
  return createHash('sha256').update(value).digest('hex')
}

function sha256File (file) {
  return sha256(fs.readFileSync(file))
}

// The long top-1000 run is only a measurement of the source that started it. A git commit
// alone is insufficient here because this harness lives under `.local` and historical runs
// mixed uncommitted Claude/Cursor edits into one directory. Hash the small, explicit runtime
// surface as well as recording the clean Git tree.
const BENCHMARK_SOURCE_FILES = [
  '.local/scripts/library-search-audit.mjs',
  // `probe-gates` is deliberately ignored from Git, so `git status` alone cannot notice a
  // mid-run edit. Keep it and its two result-classification/harness companions in the same
  // before-and-after source fingerprint.
  '.local/scripts/probe-gates.mjs',
  '.local/scripts/harness-selfcheck.mjs',
  '.local/scripts/precision-rules.mjs',
  'scripts/shiru-node-hooks.mjs',
  'scripts/ensure-anitomyscript-vendor.mjs',
  'scripts/shiru-resolve-hook.mjs',
  'scripts/ui-stub.mjs',
  'scripts/settings-stub.mjs',
  // The report is part of the certification mechanism, not an after-the-fact viewer. Pin it
  // with the probe runtime so a changed reporter cannot certify a corpus it did not define.
  'scripts/seasonal-benchmark-report.mjs',
  'package.json',
  'pnpm-lock.yaml',
  'common/modules/seasonal/grab/titleNormalize.js',
  'common/modules/seasonal/grab/showAliases.js',
  'common/modules/seasonal/grab/episodeMapping.js',
  'common/modules/seasonal/grab/baselineOrSearch.js',
  'common/modules/seasonal/grab/resolve.js',
  'common/modules/seasonal/grab/filters.js',
  'common/modules/seasonal/grab/rankCandidates.js',
  'common/modules/seasonal/grab/sortEngine.js',
  'common/modules/seasonal/grab/pick.js',
  'common/modules/seasonal/grab/mergeByHash.js',
  'common/modules/seasonal/grab/torrentId.js',
  'common/modules/seasonal/grab/curatedSize.js',
  'common/modules/seasonal/grab/deliveryPlan.js',
  'common/modules/seasonal/grab/benchmarkVerifier.js',
  'common/modules/seasonal/grab/enqueue.js',
  'common/modules/anime/anitomyParse.js',
  'common/modules/anime/episodeFromName.js',
  'common/modules/anime/videoFiles.js',
  'common/modules/torrent.js',
  'common/modules/util.js',
  'electron/src/main/seasonal/torrentioParse.js',
  'electron/src/main/seasonal/animetoshoParse.js',
  'electron/src/main/seasonal/nyaaHtmlParse.js',
  'electron/src/main/seasonal/tokyotoshoParse.js',
  'electron/src/main/seasonal/tsukihimeParse.js',
  'electron/src/preload/preload.js',
  'client/core/webtorrent.js'
]

function gitOutput (args) {
  try {
    return execFileSync('git', args, { cwd: REPOSITORY_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}

function currentBenchmarkProvenance (libraryPath, library) {
  // The year table normally lives under ignored `.local`, so it needs an explicit entry in
  // the source fingerprint whenever it exists. Record absence too: creating it halfway
  // through a run is a source change just like editing a tracked matcher module.
  const shortTitleYears = readShortTitleYearsSnapshot().source
  const sourcePaths = [
    ...BENCHMARK_SOURCE_FILES,
    ...(shortTitleYears.present ? [shortTitleYears.path] : [])
  ]
  const sourceFiles = sourcePaths.map((relativePath) => {
    const absolutePath = path.join(REPOSITORY_ROOT, relativePath)
    if (!fs.existsSync(absolutePath)) throw new Error(`benchmark source missing: ${relativePath}`)
    return { path: relativePath.replace(/\\/g, '/'), sha256: sha256File(absolutePath) }
  })
  const gitHead = gitOutput(['rev-parse', 'HEAD'])
  const gitStatus = gitOutput(['status', '--porcelain=v1'])
  const sourceTreeSha256 = sha256(JSON.stringify(sourceFiles))
  const immutable = {
    version: 'benchmark-run-v2',
    scope: BENCHMARK_SCOPE,
    targetBuilderVersion: TARGET_BUILDER_VERSION,
    targetEvidenceVersion: TARGET_EVIDENCE_VERSION,
    library: {
      sha256: sha256File(libraryPath),
      entries: Array.isArray(library?.entries) ? library.entries.length : 0
    },
    sources: {
      gitHead,
      // Never write paths/content of a dirty tree into the artifact; the boolean is enough
      // to refuse certification and the explicit source hashes make the exact cause clear.
      cleanGitTree: gitStatus === '',
      sourceTreeSha256,
      files: sourceFiles,
      shortTitleYears
    },
    node: process.version
  }
  return { ...immutable, fingerprint: sha256(JSON.stringify(immutable)) }
}

function readRunManifest (progressDir) {
  const manifestPath = path.join(progressDir, 'benchmark-manifest.json')
  if (!fs.existsSync(manifestPath)) return null
  try {
    return JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  } catch {
    throw new Error(`invalid benchmark run manifest: ${manifestPath}`)
  }
}

function prepareCertifiedRunManifest (args, library) {
  // One-off probes are development diagnostics; a corpus/batch is a public-measurement
  // candidate and must have frozen provenance from its first row onward.
  if (!(args.probeAll || args.probeBatch > 0)) return null
  const current = currentBenchmarkProvenance(args.library, library)
  if (!current.sources.gitHead || !current.sources.cleanGitTree) {
    throw new Error('Refusing a benchmark corpus from a dirty or non-Git source tree. Commit/stash changes and run from a clean pinned worktree.')
  }
  const existing = readRunManifest(args.progress)
  if (existing) {
    if (existing.fingerprint !== current.fingerprint) {
      throw new Error('Benchmark provenance differs from the existing corpus. Use a new progress directory or --reset; never resume across source/library changes.')
    }
    return existing
  }
  const manifest = { ...current, createdAt: new Date().toISOString() }
  fs.writeFileSync(path.join(args.progress, 'benchmark-manifest.json'), JSON.stringify(manifest, null, 2))
  return manifest
}

function assertRunManifestStillCurrent (manifest, args, library) {
  if (!manifest) return
  const current = currentBenchmarkProvenance(args.library, library)
  if (!current.sources.cleanGitTree || current.fingerprint !== manifest.fingerprint) {
    throw new Error('Benchmark source changed while the corpus was running. Stop here; resume only from the original clean source state or start a new corpus.')
  }
}

function nextPending (library, catalog) {
  for (const e of library.entries) {
    if (!entryTerminal(catalog.entries[String(e.id)])) return e
  }
  return null
}

async function main () {
  const args = parseArgs(process.argv.slice(2))
  if (args.metadataResolverSelftest) {
    await metadataResolverSelftest()
    return
  }
  fs.mkdirSync(args.progress, { recursive: true })

  if (args.reset) {
    // Archive rather than leave behind: stale probe-*.json from an earlier run look
    // identical to fresh ones, and analysis scripts silently read the wrong numbers.
    try {
      const stale = fs.readdirSync(args.progress).filter((f) => /^probe-\d+\.json$/.test(f))
      // Raw `.torrent` evidence belongs to the exact probe set it authenticated. Leaving it
      // in place after --reset is not a correctness hole (the raw-byte hash still has to
      // match), but it obscures provenance and can make a later audit look like one run.
      const evidenceDirs = ['selected-torrent-metadata']
        .filter((name) => fs.existsSync(path.join(args.progress, name)))
      const evidenceFiles = [TORRENT_MANIFEST_CACHE_FILE]
        .filter((name) => fs.existsSync(path.join(args.progress, name)))
      if (stale.length || evidenceDirs.length || evidenceFiles.length) {
        const dir = path.join(args.progress, 'archive-' + new Date().toISOString().replace(/[:.]/g, '-'))
        fs.mkdirSync(dir, { recursive: true })
        for (const f of stale) fs.renameSync(path.join(args.progress, f), path.join(dir, f))
        for (const name of evidenceDirs) fs.renameSync(path.join(args.progress, name), path.join(dir, name))
        for (const name of evidenceFiles) fs.renameSync(path.join(args.progress, name), path.join(dir, name))
        console.log(`Archived ${stale.length} probe files, ${evidenceDirs.length} evidence directories and ${evidenceFiles.length} evidence caches -> ${path.basename(dir)}`)
      }
    } catch (e) {
      console.warn('probe archive failed:', e?.message || e)
    }
    // These are derived views of the archived probe set. Leaving one behind is enough for a
    // dashboard or report to blend the old run into the new one.
    for (const file of [
      'catalog.json', 'entries.jsonl', 'benchmark-manifest.json', 'probe-index.json',
      'stats.jsonl', 'stats-latest.json', 'PROGRESS.md',
      // A prior READY report beside a reset / partial probe corpus is worse than no report:
      // it looks current in the launcher directory even though its evidence was archived.
      'benchmark-verification-report.json', 'probe-all.log'
    ]) {
      const target = path.join(args.progress, file)
      if (fs.existsSync(target)) fs.unlinkSync(target)
    }
    for (const f of fs.readdirSync(args.progress)) {
      if (/^probe-\d+\.json$/.test(f) || f === 'live-verify.json') {
        fs.unlinkSync(path.join(args.progress, f))
      }
    }
    console.log(`Reset audit state under ${args.progress}`)
    if (!args.export && !args.probeAll && !args.probeBatch && !args.probeNext && !args.probeId && !args.status) {
      return
    }
  }

  if (args.export) {
    const token = readToken()
    const lib = await exportLibrary(token, args.library, { user: args.user, allFormats: args.allFormats })
    const catalog = loadCatalog(args.progress)
    writeProgressMd(args.progress, lib, catalog)
    // Match --export-years: allow --probe-all / batch / id flags to continue in the same process.
    if (!args.probeAll && !args.probeBatch && !args.probeNext && !args.probeId && !args.probeIds) {
      return
    }
  }

  if (args.exportYears) {
    const range = parseYearRange(args.exportYears)
    const mode = yearFormatMode(args)
    // Keep year-coverage artifacts out of the personal-library audit dir so a
    // --probe-all here cannot clobber the existing 3360-entry catalog/probes.
    const defaultLibrary = path.join(DEFAULT_PROGRESS, 'library-tv.json')
    if (path.resolve(args.library) === path.resolve(defaultLibrary) &&
        path.resolve(args.progress) === path.resolve(DEFAULT_PROGRESS)) {
      const dirSuffix = mode === 'tv' ? String(range.start) : `${range.start}-${mode}`
      args.progress = path.join(ROOT, 'downloads', `year-coverage-${dirSuffix}`)
      args.library = path.join(args.progress, `library-${range.start}-${range.end}-${mode}.json`)
      fs.mkdirSync(args.progress, { recursive: true })
      console.log(`Using year-coverage progress dir → ${args.progress}`)
    }
    const token = readToken()
    const lib = await exportYearRange(token, args.library, {
      startYear: range.start,
      endYear: range.end,
      allFormats: args.allFormats,
      nonTv: args.nonTv,
      includeMusic: args.includeMusic
    })
    const catalog = loadCatalog(args.progress)
    writeProgressMd(args.progress, lib, catalog)
    if (!args.probeAll && !args.probeBatch && !args.probeNext && !args.probeId && !args.probeIds) {
      return
    }
  }

  if (args.status) {
    const lib = loadLibrary(args.library)
    const catalog = loadCatalog(args.progress)
    writeProgressMd(args.progress, lib, catalog)
    const pending = lib.entries.filter((e) => !entryTerminal(catalog.entries[String(e.id)])).length
    console.log(`total=${lib.entries.length} pending=${pending} terminal=${lib.entries.length - pending}`)
    return
  }

  const lib = loadLibrary(args.library)
  const catalog = loadCatalog(args.progress)
  const runManifest = prepareCertifiedRunManifest(args, lib)
  const mediaById = new Map(lib.entries.map((e) => [Number(e.id), e]))
  const resolveMedia = (id) => mediaById.get(Number(id)) || null

  /**
   * @param {any} entry
   * @param {{ keepFixed?: boolean }} [opts]
   */
  async function probeAndSave (entry, opts = {}) {
    assertRunManifestStillCurrent(runManifest, args, lib)
    const prev = catalog.entries[String(entry.id)]
    const result = await probeEntry(entry, { dry: args.dry, resolveMedia, progressDir: args.progress })
    assertRunManifestStillCurrent(runManifest, args, lib)
    if (runManifest?.fingerprint) result.runManifestFingerprint = runManifest.fingerprint
    if (opts.keepFixed && prev?.status === 'fixed' && result.status === 'ok') {
      result.status = 'fixed'
      result.ruleIds = prev.ruleIds || []
    }
    catalog.entries[String(entry.id)] = result
    saveCatalog(args.progress, catalog)
    appendJsonl(args.progress, result)
    fs.writeFileSync(
      path.join(args.progress, `probe-${entry.id}.json`),
      JSON.stringify(result, null, 2)
    )
    writeProgressMd(args.progress, lib, catalog)
    const gate = classifyProbeGates(result)
    console.log(`\nSaved probe-${entry.id}.json · status=${result.status} miss=${result.missClass}`)
    console.log(
      `RESULT ${result.id} ${String(gate.outcome).toUpperCase()} ` +
      `accept=${gate.accept} pick=${gate.pick} title=${gate.title} files=${gate.files} ` +
      `why=${gate.why}`
    )
    return result
  }

  if (args.probeAll || args.probeBatch > 0) {
    const limit = args.probeAll ? Infinity : args.probeBatch
    let done = 0
    let misses = 0
    let oks = 0
    while (done < limit) {
      const entry = nextPending(lib, catalog)
      if (!entry) {
        console.log('All entries terminal.')
        break
      }
      const result = await probeAndSave(entry)
      done++
      if (result.status === 'ok' || result.status === 'fixed' || result.status === 'index_empty' || result.status === 'official_upload' || result.status === 'not_yet_released' || result.status === 'cancelled') {
        oks++
        continue
      }
      misses++
      // --probe-all continues through misses (full library test). Batch stops.
      if (!args.probeAll) {
        writeProgressMd(args.progress, lib, catalog)
        console.log(`\nBatch stopped on miss id=${result.id} class=${result.missClass}`)
        process.exitCode = 2
        return
      }
      console.log(`  (continue) miss tally=${misses} ok=${oks} done=${done}`)
    }
    writeProgressMd(args.progress, lib, catalog)
    console.log(`\nProbe complete · probed ${done} ok=${oks} miss=${misses}`)
    process.exitCode = misses > 0 ? 2 : 0
    return
  }

  let entry = null
  if (args.probeIds) {
    // Re-probe a fixed set in one process - re-running a whole library to re-check a
    // few hundred known failures costs an hour of requests for no new information.
    const raw = fs.existsSync(args.probeIds)
      ? fs.readFileSync(args.probeIds, 'utf8')
      : args.probeIds
    const ids = [...new Set(raw.split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0))]
    const targets = ids.map((id) => lib.entries.find((e) => e.id === id)).filter(Boolean)
    console.log(`Re-probing ${targets.length} of ${ids.length} requested ids`)
    let nowOk = 0
    let stillMissing = 0
    for (const target of targets) {
      const r = await probeAndSave(target, { keepFixed: true })
      if (r.status === 'ok' || r.status === 'fixed' || r.status === 'official_upload') nowOk++
      else stillMissing++
    }
    writeProgressMd(args.progress, lib, catalog)
    console.log(`
Re-probe complete - now ok=${nowOk} still-missing=${stillMissing}`)
    process.exitCode = stillMissing > 0 ? 2 : 0
    return
  }

  if (args.probeId) {
    entry = lib.entries.find((e) => e.id === args.probeId)
    if (!entry) throw new Error(`id ${args.probeId} not in library`)
  } else if (args.probeNext) {
    entry = nextPending(lib, catalog)
    if (!entry) {
      console.log('All entries terminal.')
      writeProgressMd(args.progress, lib, catalog)
      return
    }
  } else {
    console.log('Usage: --export | --export-years <2020-now> | --reset | --probe-next | --probe-id <id> | --probe-batch <n> | --probe-all | --status | --metadata-resolver-selftest')
    return
  }

  const result = await probeAndSave(entry, { keepFixed: true })
  process.exitCode = result.status === 'ok' || result.status === 'fixed' ? 0 : 2
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
