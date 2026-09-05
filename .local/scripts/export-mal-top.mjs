/**
 * Export the top N MyAnimeList popularity rows into the library-search-audit shape.
 *
 * This is the headline coverage corpus. The per-user lists (`goge`, `cyndninja`) measure
 * whether the matcher can serve one person's taste; this measures whether it can serve the
 * thing everybody actually watches, in MAL's public popularity page order. A miss at rank 40
 * is a different kind of failure from a miss at rank 9,800, and only this corpus can tell
 * them apart — so entries keep their MAL rank and member count and stay in that order.
 *
 * Every media type MAL lists is included: TV, MOVIE, OVA, ONA, SPECIAL, MUSIC, CM, PV, TV
 * SPECIAL. No format filter, because the popularity list has no format filter — anything
 * dropped here would be a coverage number quietly measured against a smaller denominator.
 *
 * Flow: MAL `topanime.php?type=bypopularity` → AniList `idMal_in` batches → ani.zip for the
 * leftovers → library-*.json. The source is direct MAL only. Its paginated page has no
 * snapshot token, so this exporter records the first occurrence of each MAL id in page order
 * and skips later duplicate rows instead of pretending those pages form an atomic snapshot.
 *
 * Mapping goes through AniList's own `idMal_in` rather than ani.zip per id, which is the
 * whole difference between three minutes and twenty: 10,000 ids is 200 batched GraphQL
 * requests, against 10,000 sequential ani.zip lookups. ani.zip is still consulted, but only
 * for the handful AniList does not answer for.
 *
 * Usage (from repo root):
 *   node --import ./scripts/shiru-node-hooks.mjs ./.local/scripts/export-mal-top.mjs
 *   … --limit 10000                 how many MAL ids to take (default 10000)
 *   … --progress <dir>              default .local/downloads/mal-top-coverage
 *   … --out <file>                  default <progress>/library-all.json
 *
 * Then probe it with the ordinary audit:
 *   node --import ./scripts/shiru-node-hooks.mjs ./.local/scripts/library-search-audit.mjs \
 *     --library .local/downloads/mal-top-coverage/library-all.json \
 *     --progress .local/downloads/mal-top-coverage --reset --probe-all
 *
 * A full probe of 10,000 entries is an overnight job and it hammers the indexers. Do not
 * start one casually; `--probe-ids` against this library answers most questions.
 *
 * Auth for AniList: AL_TOKEN / ANILIST_TOKEN env, or downloads/library-search-audit/.al-token
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import assert from 'node:assert/strict'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { acquireStrictBenchmarkLock } from './strict-benchmark-lock.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const DEFAULT_PROGRESS = path.join(ROOT, 'downloads', 'library-search-audit')
const ANIZIP = 'https://api.ani.zip'
const UA = 'Shiru-MAL-Top-Export/1.0'
// Keep this in lockstep with library-search-audit.mjs.  The certified probe refuses an
// export without typed AniList relations because source material titles cannot safely
// participate in a torrent sibling oracle.
const LIBRARY_SCHEMA_VERSION = 'audit-library-v6-certified-mal-universe'
// A response checkpoint is only safe when it proves the exact GraphQL projection that the
// certified runner consumes. V1 predates typed relations; v2 stored only a normalized first
// page and could hide a second candidate. V3 retains the exhaustive raw candidate response.
const ANILIST_BATCH_CACHE_VERSION = 3
const ANILIST_MEDIA_PROJECTION = 'media-fields-v2-typed-relations-status-end-date'
const ANILIST_RELEASE_STATUSES = new Set(['FINISHED', 'RELEASING', 'NOT_YET_RELEASED', 'CANCELLED', 'HIATUS'])
const ANILIST_PAGE_SIZE = 50
const ANILIST_MAX_MAPPING_PAGES = 20
// V4 freezes the MAL fields used to disambiguate a 1:N AniList idMal result. Older
// checkpoints truncated multi-word formats and did not retain episode/start-month facts.
const MAL_RANKING_CACHE_VERSION = 4
const MAL_RANKING_ORDER = 'mal_page_order_first_seen_unique'
const MAL_DETAIL_CACHE_VERSION = 1
const ANILIST_START_DATE_MAPPING_EVIDENCE_VERSION = 'anilist-idmal-episode-one-start-date-v2'
const ANIZIP_FALLBACK_CACHE_VERSION = 1
const MAL_PAGE_SIZE = 50
const DEDUP_BUDGET_EXIT_CODE = 4
const TRANSIENT_UPSTREAM_EXIT_CODE = 75
const UPSTREAM_REQUEST_TIMEOUT_MS = 45_000
// A moving page boundary can repeat a handful of IDs. We look beyond the nominal cutoff only
// enough to replace those repeats; otherwise a bad source could silently turn "top 10k" into an
// arbitrary deep crawl. Ten percent is deliberately generous for the observed boundary drift.
const MAL_DEDUP_OVERFETCH_RANKS = (limit) => Math.max(MAL_PAGE_SIZE, Math.ceil(limit * 0.1))

function parseArgs (argv) {
  const out = { limit: 10_000, progress: '', out: '', selftest: false }
  const valueAfter = (flag, index) => {
    if (index + 1 >= argv.length || String(argv[index + 1]).startsWith('--')) {
      throw new Error(`${flag} requires a value`)
    }
    return argv[index + 1]
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--limit') {
      const limit = Number(valueAfter(a, i))
      i++
      if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('--limit must be a positive integer')
      out.limit = limit
    }
    else if (a === '--progress') {
      out.progress = path.resolve(valueAfter(a, i))
      i++
    } else if (a === '--out') {
      out.out = path.resolve(valueAfter(a, i))
      i++
    }
    else if (a === '--selftest') out.selftest = true
    else throw new Error(`Unknown argument: ${a}`)
  }
  if (!out.progress) out.progress = path.join(ROOT, 'downloads', 'mal-top-coverage')
  if (!out.out) out.out = path.join(out.progress, 'library-all.json')
  return out
}

function sleep (ms) {
  return new Promise((r) => setTimeout(r, ms))
}

function assertExporterLaunchLease (progressDir) {
  const root = path.resolve(progressDir)
  const lockPath = path.join(root, 'benchmark-launch.lock')
  if (!fs.existsSync(lockPath)) return
  let lock
  try {
    lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'))
  } catch {
    throw new Error(`MAL export refused: unreadable benchmark launch lease at ${lockPath}`)
  }
  const inheritedToken = String(process.env.SHIRU_BENCHMARK_LAUNCH_TOKEN || '')
  if (lock?.version !== 'benchmark-launch-lock-v1' || lock?.owner !== 'benchmark_job' ||
      path.resolve(String(lock?.progressDir || '')) !== root || !inheritedToken || lock?.token !== inheritedToken) {
    throw new Error(`MAL export refused: another benchmark launch owns ${lockPath}`)
  }
}

class TransientUpstreamError extends Error {
  constructor (message, options = {}) {
    super(message, options)
    this.name = 'TransientUpstreamError'
  }
}

function isRetryableAniListResponse (status, message, sawTransientFailure = false) {
  return status === 429 || status >= 500 || /too many requests/i.test(message) ||
    (sawTransientFailure && /invalid token/i.test(message))
}

function readToken () {
  const env = process.env.AL_TOKEN || process.env.ANILIST_TOKEN
  if (env) return env.trim()
  const p = path.join(DEFAULT_PROGRESS, '.al-token')
  if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8').trim()
  throw new Error('Missing AniList token (AL_TOKEN or downloads/library-search-audit/.al-token)')
}

async function fetchJson (url, { retries = 8, headers = {}, notFoundReceipt = null } = {}) {
  for (let attempt = 0; ; attempt++) {
    let res
    try {
      res = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': UA, ...headers },
        signal: AbortSignal.timeout(UPSTREAM_REQUEST_TIMEOUT_MS)
      })
    } catch (error) {
      if (attempt >= retries) throw new TransientUpstreamError(`Network error fetching ${url}: ${error?.message || error}`, { cause: error })
      const wait = Math.min(90_000, 1500 * (2 ** attempt))
      console.warn(`  network error ${url} — sleep ${Math.round(wait / 1000)}s (attempt ${attempt + 1}/${retries})`)
      await sleep(wait)
      continue
    }
    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      const wait = Math.min(90_000, 1500 * (2 ** attempt))
      console.warn(`  ${res.status} ${url} — sleep ${Math.round(wait / 1000)}s (attempt ${attempt + 1}/${retries})`)
      await sleep(wait)
      continue
    }
    if (res.status === 404 && typeof notFoundReceipt === 'function') {
      return notFoundReceipt(await res.text())
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      if (res.status === 429 || res.status >= 500) {
        throw new TransientUpstreamError(`HTTP ${res.status} ${url}: ${body.slice(0, 200)}`)
      }
      throw new Error(`HTTP ${res.status} ${url}: ${body.slice(0, 200)}`)
    }
    try {
      return await res.json()
    } catch (error) {
      if (attempt >= retries) throw new TransientUpstreamError(`Invalid JSON from ${url}: ${error?.message || error}`, { cause: error })
      const wait = Math.min(90_000, 1500 * (2 ** attempt))
      console.warn(`  invalid JSON ${url} — sleep ${Math.round(wait / 1000)}s (attempt ${attempt + 1}/${retries})`)
      await sleep(wait)
    }
  }
}

async function alGraphql (token, query, variables = {}, { retries = 8 } = {}) {
  let sawTransientFailure = false
  for (let attempt = 0; ; attempt++) {
    let res
    try {
      res = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: token },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(UPSTREAM_REQUEST_TIMEOUT_MS)
      })
    } catch (e) {
      if (attempt >= retries) throw new TransientUpstreamError(`AniList network error: ${e?.message || e}`, { cause: e })
      sawTransientFailure = true
      const wait = Math.min(90_000, 2500 * (2 ** attempt))
      console.warn(`  AniList network error — sleep ${Math.round(wait / 1000)}s (attempt ${attempt + 1}/${retries})`)
      await sleep(wait)
      continue
    }
    let json = null
    try { json = await res.json() } catch { json = null }
    const errMsg = json?.errors?.map((e) => e.message).join('; ') || ''
    const retryableResponse = isRetryableAniListResponse(res.status, errMsg, sawTransientFailure)
    if (retryableResponse && attempt < retries) {
      sawTransientFailure = true
      const wait = Math.min(90_000, 2500 * (2 ** attempt))
      const why = res.status === 429 || /too many requests/i.test(errMsg)
        ? 'rate-limited'
        : /invalid token/i.test(errMsg) ? 'temporary auth rejection' : `HTTP ${res.status}`
      console.warn(`  AniList ${why} — sleep ${Math.round(wait / 1000)}s (attempt ${attempt + 1}/${retries})`)
      await sleep(wait)
      continue
    }
    if (retryableResponse) {
      throw new TransientUpstreamError(`AniList GraphQL failed: ${errMsg || res.status}`)
    }
    if (!res.ok || json?.errors?.length) throw new Error(`AniList GraphQL failed: ${errMsg || res.status}`)
    if (!json || typeof json !== 'object') throw new TransientUpstreamError('AniList GraphQL returned invalid JSON')
    return json
  }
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
nextAiringEpisode { episode timeUntilAiring }
seasonYear
startDate { year month day }
endDate { year month day }
relations { edges { relationType(version:2) node {
  id type format episodes seasonYear startDate { year month day }
  title { romaji english native userPreferred }
  synonyms
} } }
`
// Cache the literal projection hash too: changing a field in MEDIA_FIELDS without bumping a
// hand-maintained label must still force a fresh, fully pinned response.
const ANILIST_MEDIA_FIELDS_SHA256 = crypto.createHash('sha256').update(MEDIA_FIELDS).digest('hex')

/** Minimal entity decode for titles lifted out of MAL's HTML. */
function decodeEntities (s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .trim()
}

const MAL_MONTHS = new Map([
  ['jan', 1], ['feb', 2], ['mar', 3], ['apr', 4], ['may', 5], ['jun', 6],
  ['jul', 7], ['aug', 8], ['sep', 9], ['oct', 10], ['nov', 11], ['dec', 12]
])

function validYearMonth (value) {
  return Number.isSafeInteger(value?.year) && value.year >= 1900 && value.year <= 3000 &&
    Number.isSafeInteger(value?.month) && value.month >= 1 && value.month <= 12
}

const MAL_RAW_ROW_KEYS = ['malId', 'rawRank', 'members', 'title', 'type', 'episodes', 'startDate']
const MAL_SELECTED_ROW_KEYS = [...MAL_RAW_ROW_KEYS, 'rank']

function validMalRankingDetails (row) {
  return (row?.episodes === null || (Number.isSafeInteger(row?.episodes) && row.episodes > 0)) &&
    (row?.startDate === null || (hasExactKeys(row?.startDate, ['year', 'month']) && validYearMonth(row.startDate)))
}

function parseMalRankingInfo (info) {
  const lines = decodeEntities(String(info || '')
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  const format = lines[0]?.match(/^(.+?)\s*\(\s*(\?|\d+)\s+eps?\s*\)$/i)
  const start = lines.slice(1).join(' ').match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{4})\b/i)
  if (!format) return null
  const type = format[1].replace(/\s+/g, ' ').trim()
  const episodes = format[2] === '?' ? null : Number(format[2])
  const startDate = start ? { year: Number(start[2]), month: MAL_MONTHS.get(start[1].toLowerCase()) } : null
  if (!type || !(episodes === null || (Number.isSafeInteger(episodes) && episodes > 0)) ||
      !(startDate === null || validYearMonth(startDate))) return null
  return { type, episodes, startDate }
}

/** Bound direct-MAL de-duplication so a pathological moving page cannot become an unbounded crawl. */
function rawFetchCeiling (limit) {
  return Math.ceil((limit + MAL_DEDUP_OVERFETCH_RANKS(limit)) / MAL_PAGE_SIZE) * MAL_PAGE_SIZE
}

/**
 * Raw rows preserve MAL's literal page positions.  IDs may repeat when a live page boundary
 * shifts, but a retry may resume only after a complete, contiguous upstream page.
 */
function validRawTopRows (rawRows, rawFetchedThrough) {
  if (!Array.isArray(rawRows) || !Number.isSafeInteger(rawFetchedThrough) || rawFetchedThrough < 0 ||
      rawFetchedThrough % MAL_PAGE_SIZE !== 0 || rawRows.length !== rawFetchedThrough) return false
  for (let i = 0; i < rawRows.length; i++) {
    const row = rawRows[i]
    const malId = row?.malId
    const members = row?.members
    if (!hasExactKeys(row, MAL_RAW_ROW_KEYS) || !Number.isSafeInteger(malId) || malId <= 0 || row.rawRank !== i + 1 ||
        !Number.isSafeInteger(members) || members <= 0 || typeof row.title !== 'string' || !row.title.trim() ||
        typeof row.type !== 'string' || !row.type.trim() ||
        !validMalRankingDetails(row)) return false
  }
  return true
}

/**
 * The certified universe is deterministic even if MAL repeats an ID: retain its first raw
 * occurrence, assign compact benchmark ranks, and stop at the requested number of unique IDs.
 */
function firstSeenSelection (rawRows, limit) {
  const firstRawRankById = new Map()
  const rows = []
  const duplicateOccurrences = []
  for (const raw of rawRows) {
    if (rows.length >= limit) break
    const malId = Number(raw.malId)
    const firstRawRank = firstRawRankById.get(malId)
    if (firstRawRank != null) {
      duplicateOccurrences.push({ malId, rawRank: Number(raw.rawRank), firstRawRank })
      continue
    }
    firstRawRankById.set(malId, Number(raw.rawRank))
    rows.push({ ...raw, rank: rows.length + 1 })
  }
  return {
    rows,
    duplicateOccurrences,
    rawSelectionThrough: rows.length ? Number(rows.at(-1).rawRank) : 0
  }
}

function sameRows (left, right) {
  return JSON.stringify(left) === JSON.stringify(right)
}

function validSelectedRows (rows, rawRows, limit) {
  if (!Array.isArray(rows) || rows.length > limit || !validCompactTopRows(rows)) return false
  const selection = firstSeenSelection(rawRows, limit)
  return sameRows(rows, selection.rows)
}

function validCompactTopRows (rows) {
  if (!Array.isArray(rows)) return false
  const ids = new Set()
  let priorRawRank = 0
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index]
    const malId = row?.malId
    const members = row?.members
    const rawRank = row?.rawRank
    if (!hasExactKeys(row, MAL_SELECTED_ROW_KEYS) || !Number.isSafeInteger(malId) || malId <= 0 || ids.has(malId) || row.rank !== index + 1 ||
        !Number.isSafeInteger(rawRank) || rawRank <= priorRawRank || rawRank < index + 1 ||
        !Number.isSafeInteger(members) || members <= 0 || typeof row.title !== 'string' || !row.title.trim() ||
        typeof row.type !== 'string' || !row.type.trim() ||
        !validMalRankingDetails(row)) return false
    ids.add(malId)
    priorRawRank = rawRank
  }
  return true
}

function readTopCache (file, args) {
  try {
    const cached = JSON.parse(fs.readFileSync(file, 'utf8'))
    const rawFetchedThrough = cached?.rawFetchedThrough
    const rawRows = cached?.rawSourceRows
    const rows = cached?.sourceRows
    const selection = firstSeenSelection(rawRows, args.limit)
    const complete = selection.rows.length === args.limit
    if (
      cached?.version !== MAL_RANKING_CACHE_VERSION ||
      cached?.ordering !== MAL_RANKING_ORDER ||
      cached?.sourcePolicy !== 'mal' ||
      cached?.actualSource !== 'mal' ||
      cached?.limit !== args.limit ||
      cached?.rawFetchCeiling !== rawFetchCeiling(args.limit) ||
      rawFetchedThrough > rawFetchCeiling(args.limit) ||
      !validRawTopRows(rawRows, rawFetchedThrough) ||
      !validSelectedRows(rows, rawRows, args.limit) ||
      Boolean(cached?.complete) !== complete
    ) return null
    return { rawRows, rows: selection.rows, selection, complete }
  } catch {
    return null
  }
}

function writeTopCache (file, args, rawRows) {
  const rawFetchedThrough = rawRows.length
  const selection = firstSeenSelection(rawRows, args.limit)
  if (!validRawTopRows(rawRows, rawFetchedThrough) || rawFetchedThrough > rawFetchCeiling(args.limit) ||
      !validSelectedRows(selection.rows, rawRows, args.limit)) {
    throw new Error('Refusing to checkpoint malformed direct-MAL ranking rows.')
  }
  const payload = {
    version: MAL_RANKING_CACHE_VERSION,
    sourcePolicy: 'mal',
    actualSource: 'mal',
    ordering: MAL_RANKING_ORDER,
    fetchedAt: new Date().toISOString(),
    limit: args.limit,
    complete: selection.rows.length === args.limit,
    rawFetchedThrough,
    rawFetchCeiling: rawFetchCeiling(args.limit),
    rawSourceRows: rawRows,
    sourceRows: selection.rows
  }
  // A source checkpoint is the retry boundary. Keep the preceding complete checkpoint intact
  // until the replacement JSON exists, so an interruption never turns a resumable crawl into a
  // malformed file that has to start over.
  const tmp = `${file}.${process.pid}.tmp`
  try {
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2))
    fs.renameSync(tmp, file)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
  return { ...selection, rawFetchedThrough, rawFetchCeiling: rawFetchCeiling(args.limit), complete: payload.complete }
}

function malRankFromRow (tr) {
  // MAL has served both the historical <i> and the current <span> rank label. Requiring the
  // complete closing tag prevents a partial match from accepting an unrelated number later in
  // the row.
  return Number((tr.match(/top-anime-rank-text[^>]*>\s*(\d+)\s*<\/(?:i|span)>/i) || [])[1])
}

function malResponseEvidence (url, res, html, rows) {
  return {
    url,
    status: Number(res?.status),
    fetchedAt: new Date().toISOString(),
    responseSha256: crypto.createHash('sha256').update(html).digest('hex'),
    rows,
    html
  }
}

function malEvidenceForReceipt (evidence) {
  if (!evidence) return null
  const { html, ...rest } = evidence
  return rest
}

function sourceRowsSha256 (rows) {
  return crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex')
}

/** Preserve a malformed or unavailable direct-MAL page as source evidence; never accept it. */
function writeMalSourceAnomaly (dir, event) {
  fs.mkdirSync(dir, { recursive: true })
  const detectedAt = new Date().toISOString()
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify({
    kind: event.kind,
    offset: event.offset,
    rawFetchedThrough: event.rawFetchedThrough,
    rawFetchCeiling: event.rawFetchCeiling,
    pageSha256: event.page?.responseSha256 || null,
    pageError: event.page?.error || null
  })).digest('hex').slice(0, 16)
  const stem = `${detectedAt.replace(/[:.]/g, '')}-${fingerprint}`
  const htmlFiles = {}
  for (const [label, evidence] of [['page', event.page]]) {
    if (!evidence?.html) continue
    const file = `${stem}-${label}.html`
    fs.writeFileSync(path.join(dir, file), evidence.html)
    htmlFiles[label] = file
  }
  const receipt = {
    version: 'mal-ranking-source-anomaly-v1',
    detectedAt,
    ...event,
    page: malEvidenceForReceipt(event.page),
    htmlFiles
  }
  const file = path.join(dir, `${stem}.json`)
  fs.writeFileSync(file, JSON.stringify(receipt, null, 2))
  return file
}

function sourceUnavailableEvidence (url, error) {
  return {
    url,
    fetchedAt: new Date().toISOString(),
    error: String(error?.message || error || 'unknown source error')
  }
}

/**
 * MAL's Most Popular ranking, read from MyAnimeList itself.
 *
 * `topanime.php?type=bypopularity&limit=<offset>` provides the direct public ranking in
 * fifty-row pages. Each raw page is retained exactly as received; first-seen de-duplication is
 * a declared benchmark policy, rather than an attempt to make mutable pagination atomic.
 *
 * The parser validates each raw position but intentionally permits repeated MAL IDs. The
 * caller records the first one and advances past the later occurrence.
 */
function parseMalTopPage (html, { offset, pageSize = MAL_PAGE_SIZE }) {
  const fromRank = offset + 1
  const toRank = offset + pageSize
  const expected = pageSize
  const trs = html.match(/<tr class="ranking-list">[\s\S]*?<\/tr>/g) || []
  if (!trs.length) {
    // A 200 challenge/maintenance page is not evidence that the popularity ranking ended.
    throw new Error(`MAL page ${offset} has no ranking rows; refusing to call an unstructured response an exhausted universe.`)
  }
  const byRank = new Map()
  for (const tr of trs) {
    const rank = malRankFromRow(tr)
    if (!Number.isSafeInteger(rank) || rank < fromRank || rank > toRank) continue
    const malId = Number((tr.match(/myanimelist\.net\/anime\/(\d+)\//) || [])[1])
    const info = (tr.match(/<div class="information di-ib[^"]*">([\s\S]*?)<\/div>/) || [])[1] || ''
    const text = decodeEntities(info.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
    const membersText = (text.match(/([\d,]+)\s*members/i) || [])[1]
    const members = Number(String(membersText || '').replace(/,/g, ''))
    const title = decodeEntities((tr.match(/anime_ranking_h3"><a[^>]*>([^<]+)<\/a>/) || [])[1] || '')
    const rankingInfo = parseMalRankingInfo(info)
    if (!Number.isSafeInteger(malId) || malId <= 0 || !Number.isSafeInteger(members) || members <= 0 || !title || !rankingInfo || byRank.has(rank)) {
      throw new Error(`MAL page ${offset} has malformed or duplicate ranking row ${rank || '?'}`)
    }
    byRank.set(rank, { malId, rawRank: rank, members, title, ...rankingInfo })
  }
  if (byRank.size !== expected) {
    throw new Error(`MAL page ${offset} parsed ${byRank.size}/${expected} required ranking rows; refusing a hole in the raw source page.`)
  }
  const rows = []
  for (let rank = fromRank; rank <= toRank; rank++) {
    const row = byRank.get(rank)
    if (!row) throw new Error(`MAL page ${offset} has a non-contiguous raw rank.`)
    rows.push(row)
  }
  return { rows, exhausted: false }
}

async function fetchMalTopPage (url, parseOptions) {
  let lastError = null
  let lastEvidence = null
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: 'text/html' },
        signal: AbortSignal.timeout(UPSTREAM_REQUEST_TIMEOUT_MS)
      })
      const html = await res.text()
      lastEvidence = malResponseEvidence(url, res, html, null)
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const parsed = parseMalTopPage(html, parseOptions)
      return { page: { ...parsed, evidence: malResponseEvidence(url, res, html, parsed.rows) }, lastError: null }
    } catch (error) {
      lastError = error
      if (attempt === 4) break
      const wait = Math.min(60_000, 2000 * (2 ** attempt))
      console.warn(`  ${error?.message || error} ${url} — sleep ${Math.round(wait / 1000)}s (attempt ${attempt + 1}/5)`)
      await sleep(wait)
    }
  }
  return { page: null, lastError, evidence: lastEvidence }
}

function parseMalAnimeDetailAiredFact (html) {
  const source = String(html || '')
  const label = /<span\b(?=[^>]*\bclass=(?:"[^"]*\bdark_text\b[^"]*"|'[^']*\bdark_text\b[^']*'))[^>]*>\s*Aired:\s*<\/span>/i.exec(source)
  if (!label) return null
  const tail = source.slice(label.index + label[0].length, label.index + label[0].length + 5000)
  const closingDiv = tail.search(/<\/div\s*>/i)
  if (closingDiv < 0) return null
  const airedHtml = tail.slice(0, closingDiv)
  const airedText = decodeEntities(airedHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
  if (!airedText) return null
  const month = '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)'
  const exactStart = new RegExp(`^(${month})\\s+(\\d{1,2}),\\s*(\\d{4})(?:\\s+to\\s+(?:${month}\\s+\\d{1,2},\\s*\\d{4}|\\?))?$`, 'i')
  const start = exactStart.exec(airedText)
  if (start) {
    const startDate = {
      year: Number(start[3]),
      month: MAL_MONTHS.get(start[1].slice(0, 3).toLowerCase()),
      day: Number(start[2])
    }
    return validFullDate(startDate) ? { kind: 'exact', airedText, startDate } : null
  }

  // Only a positively structured MAL value may become a durable "no exact date" result.
  // Missing labels, truncated markup, and arbitrary challenge text remain protocol failures.
  if (/^(?:Not available|Unknown|Not yet aired|\?)$/i.test(airedText)) {
    return { kind: 'non_exact', airedText, startDate: null }
  }
  const partialStart = new RegExp(`^(?:${month}\\s+\\d{4}|\\d{4})(?:\\s+to\\s+(?:\\?|${month}(?:\\s+\\d{1,2},)?\\s+\\d{4}|\\d{4}))?$`, 'i')
  return partialStart.test(airedText) ? { kind: 'non_exact', airedText, startDate: null } : null
}

function parseMalAnimeDetailStart (html) {
  const fact = parseMalAnimeDetailAiredFact(html)
  return fact?.kind === 'exact' ? { airedText: fact.airedText, startDate: fact.startDate } : null
}

function htmlTagAttribute (tag, name) {
  const escapedName = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`\\b${escapedName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(String(tag || ''))
  return match ? decodeEntities(match[1] ?? match[2] ?? '') : null
}

function malAnimeIdentityIds (html) {
  const source = String(html || '')
  const urls = []
  for (const tag of source.match(/<link\b[^>]*>/gi) || []) {
    const rel = htmlTagAttribute(tag, 'rel')
    if (!String(rel || '').split(/\s+/).some((token) => token.toLowerCase() === 'canonical')) continue
    const href = htmlTagAttribute(tag, 'href')
    if (!href) return null
    urls.push(href)
  }
  for (const tag of source.match(/<meta\b[^>]*>/gi) || []) {
    const property = htmlTagAttribute(tag, 'property') || htmlTagAttribute(tag, 'name')
    if (String(property || '').toLowerCase() !== 'og:url') continue
    const content = htmlTagAttribute(tag, 'content')
    if (!content) return null
    urls.push(content)
  }
  if (urls.length === 0) return null
  const ids = []
  for (const value of urls) {
    try {
      const url = new URL(value)
      const match = url.pathname.match(/^\/anime\/(\d+)(?:\/|$)/)
      if (url.protocol !== 'https:' || !['myanimelist.net', 'www.myanimelist.net'].includes(url.hostname.toLowerCase()) ||
          !match || url.username || url.password || url.port) return null
      const id = Number(match[1])
      if (!Number.isSafeInteger(id) || id <= 0) return null
      ids.push(id)
    } catch {
      return null
    }
  }
  return ids
}

function validMalAnimeDetailIdentity (html, malId) {
  const ids = malAnimeIdentityIds(html)
  return Array.isArray(ids) && ids.length > 0 && ids.every((id) => id === malId)
}

function parseMalAnimeDetailPageFact (html, malId) {
  return validMalAnimeDetailIdentity(html, malId) ? parseMalAnimeDetailAiredFact(html) : null
}

function validIsoTimestamp (value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false
  try {
    return new Date(value).toISOString() === value
  } catch {
    return false
  }
}

function malDetailCachePath (cacheDir, malId) {
  return path.join(cacheDir, `mal-${Number(malId)}.json`)
}

function malDetailEvidenceFromCache (cached) {
  return {
    version: 'mal-anime-detail-start-v1',
    endpoint: cached.endpoint,
    malId: Number(cached.malId),
    fetchedAt: cached.fetchedAt,
    responseSha256: cached.responseSha256,
    responseBody: cached.responseBody,
    airedText: cached.airedText,
    startDate: cached.startDate
  }
}

function validMalDetailCache (cached, malId) {
  const evidence = malDetailEvidenceFromCache(cached || {})
  return hasExactKeys(cached, ['version', 'endpoint', 'malId', 'fetchedAt', 'httpStatus', 'responseSha256', 'responseBody', 'airedText', 'startDate']) &&
    cached.version === MAL_DETAIL_CACHE_VERSION && cached.httpStatus === 200 &&
    Number.isSafeInteger(cached?.malId) && cached.malId === malId &&
    validMalDetailStartEvidence(evidence, malId)
}

function readCachedMalDetailStart (cacheDir, malId) {
  if (!cacheDir) return null
  try {
    const cached = JSON.parse(fs.readFileSync(malDetailCachePath(cacheDir, malId), 'utf8'))
    return validMalDetailCache(cached, malId) ? malDetailEvidenceFromCache(cached) : null
  } catch {
    return null
  }
}

function writeCachedMalDetailStart (cacheDir, malId, html, fetchedAt = new Date().toISOString()) {
  const endpoint = `https://myanimelist.net/anime/${Number(malId)}`
  const parsed = parseMalAnimeDetailStart(html)
  if (!parsed) throw new Error(`MAL detail page has no exact Aired start date for MAL ${Number(malId)}`)
  const cached = {
    version: MAL_DETAIL_CACHE_VERSION,
    endpoint,
    malId: Number(malId),
    fetchedAt,
    httpStatus: 200,
    responseSha256: crypto.createHash('sha256').update(html).digest('hex'),
    responseBody: html,
    airedText: parsed.airedText,
    startDate: parsed.startDate
  }
  if (!validMalDetailCache(cached, malId)) throw new Error(`Refusing malformed MAL detail checkpoint for MAL ${Number(malId)}`)
  fs.mkdirSync(cacheDir, { recursive: true })
  const file = malDetailCachePath(cacheDir, malId)
  const tmp = `${file}.${process.pid}.tmp`
  try {
    fs.writeFileSync(tmp, JSON.stringify(cached, null, 2))
    fs.renameSync(tmp, file)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
  return malDetailEvidenceFromCache(cached)
}

function isRetryableMalDetailResponse (status) {
  return status === 403 || status === 408 || status === 425 || status === 429 || status >= 500
}

async function fetchMalDetailStart (row, cacheDir, {
  fetchImpl = globalThis.fetch,
  sleepImpl = sleep,
  attempts = 5
} = {}) {
  const malId = row?.malId
  if (!Number.isSafeInteger(malId) || malId <= 0 || typeof fetchImpl !== 'function' ||
      typeof sleepImpl !== 'function' || !Number.isSafeInteger(attempts) || attempts < 1) {
    throw new Error('MAL detail lookup requires a positive native MAL id and valid retry runtime.')
  }
  const endpoint = `https://myanimelist.net/anime/${malId}`
  const cached = readCachedMalDetailStart(cacheDir, malId)
  if (cached) return cached

  const retryTransient = async (error, attempt) => {
    if (attempt + 1 >= attempts) {
      throw new TransientUpstreamError(
        `MAL detail ${malId} remained unavailable after ${attempts} attempt(s): ${error?.message || error}`,
        { cause: error }
      )
    }
    const wait = Math.min(30_000, 1500 * (2 ** attempt))
    console.warn(`  MAL detail ${malId}: ${error?.message || error} — sleep ${Math.round(wait / 1000)}s (attempt ${attempt + 1}/${attempts})`)
    await sleepImpl(wait)
  }

  for (let attempt = 0; attempt < attempts; attempt++) {
    let res
    let html
    try {
      res = await fetchImpl(endpoint, {
        headers: { 'User-Agent': UA, Accept: 'text/html' },
        signal: AbortSignal.timeout(UPSTREAM_REQUEST_TIMEOUT_MS)
      })
      html = await res.text()
    } catch (error) {
      await retryTransient(error, attempt)
      continue
    }
    if (!res?.ok) {
      const error = new Error(`HTTP ${res?.status ?? 'unknown'}`)
      if (!isRetryableMalDetailResponse(Number(res?.status))) throw error
      await retryTransient(error, attempt)
      continue
    }
    if (res.status !== 200) {
      await retryTransient(new Error(`unexpected HTTP ${res.status}`), attempt)
      continue
    }

    let fact
    try {
      fact = parseMalAnimeDetailPageFact(html, malId)
    } catch (error) {
      await retryTransient(error, attempt)
      continue
    }
    if (!fact) {
      await retryTransient(new Error('response failed MAL identity/Aired validation'), attempt)
      continue
    }
    if (fact.kind === 'non_exact') return null

    // Cache persistence is local correctness, not an upstream retry. Let any write failure
    // abort the export instead of silently converting it into a quarantined mapping.
    return writeCachedMalDetailStart(cacheDir, malId, html)
  }
  throw new TransientUpstreamError(`MAL detail ${malId} exhausted its retry loop.`)
}

async function fetchTopFromMal (limit, onPage, existingRawRows = [], onAnomaly = null) {
  const rawRows = [...existingRawRows]
  if (!validRawTopRows(rawRows, rawRows.length)) {
    throw new Error('Direct-MAL checkpoint is not a complete sequence of raw 50-row pages.')
  }
  let selection = firstSeenSelection(rawRows, limit)
  const ceiling = rawFetchCeiling(limit)
  if (rawRows.length > 0) {
    console.log(`  resuming direct MAL at raw rank ${rawRows.length + 1} (${selection.rows.length}/${limit} unique ids)`)
  }

  for (let offset = rawRows.length; selection.rows.length < limit && offset < ceiling; offset += MAL_PAGE_SIZE) {
    const url = `https://myanimelist.net/topanime.php?type=bypopularity&limit=${offset}`
    const pageRequest = await fetchMalTopPage(url, { offset, pageSize: MAL_PAGE_SIZE })
    const pageResult = pageRequest.page
    if (!pageResult) {
      const receipt = onAnomaly?.({
        kind: 'page_unparseable',
        offset,
        rawFetchedThrough: rawRows.length,
        page: pageRequest.evidence || sourceUnavailableEvidence(url, pageRequest.lastError)
      })
      console.error(`  MyAnimeList page at raw offset ${offset} could not be parsed. Keeping ${rawRows.length} complete raw rows for retry.${receipt ? ` Evidence: ${receipt}` : ''}`)
      console.error(`  ${pageRequest.lastError?.message || pageRequest.lastError || 'unknown page error'}`)
      return { rawRows, selection, exhausted: false, incompleteReason: 'source_unavailable' }
    }
    rawRows.push(...pageResult.rows)
    selection = firstSeenSelection(rawRows, limit)
    const page = offset / MAL_PAGE_SIZE + 1
    const pageDuplicates = selection.duplicateOccurrences.filter((duplicate) => duplicate.rawRank > offset).length
    if (page % 10 === 0 || selection.rows.length >= limit || pageDuplicates > 0) {
      console.log(`  MAL page ${page} (raw ${offset + 1}-${offset + MAL_PAGE_SIZE}) · unique=${selection.rows.length}/${limit} · duplicate-skips=${selection.duplicateOccurrences.length}`)
    }
    // Checkpoint only after all fifty raw positions. It carries enough information to derive
    // both the compact first-seen list and the exact next raw offset after a process failure.
    onPage?.(rawRows)
    if (selection.rows.length < limit) await sleep(1000)
  }
  return {
    rawRows,
    selection,
    exhausted: selection.rows.length >= limit,
    incompleteReason: selection.rows.length >= limit ? null : 'dedup_budget_exhausted'
  }
}

/**
 * AniList answers `idMal_in` fifty at a time, so the whole mapping is 200 requests. Each
 * successful batch is cached independently: an upstream 5xx must never throw away the
 * first hundred requests of an overnight export.
 * @returns {Promise<Map<number, any>>} keyed by MAL id
 */
function batchCachePath (cacheDir, ids, batchNumber, kind) {
  const key = crypto.createHash('sha256').update(`${kind}:${ids.join(',')}`).digest('hex').slice(0, 16)
  return path.join(cacheDir, `${kind}-batch-${String(batchNumber).padStart(3, '0')}-${key}.json`)
}

function hasCompleteAniListMedia (media) {
  const id = media?.id
  const hasTitle = Object.values(media?.title || {}).some((title) => typeof title === 'string' && !!title.trim())
  if (!Number.isSafeInteger(id) || id <= 0 || typeof media?.status !== 'string' || !ANILIST_RELEASE_STATUSES.has(media.status)) return false
  if (!hasTitle || !Array.isArray(media?.relations?.edges)) return false
  return media.relations.edges.every((edge) => {
    const node = edge?.node
    if (node?.id == null) return true
    return Number.isSafeInteger(node.id) && node.id > 0 && !!String(node?.type || '').trim()
  })
}

/** Every cached/live row must belong to its request; exact-id reads can also require completeness. */
function validAniListBatchMedia (media, ids, {
  identityField,
  allowDuplicateIdentities = false,
  requireEveryRequestedIdentity = false
}) {
  if (!Array.isArray(media)) return false
  if (!ids.every((id) => Number.isSafeInteger(id) && id > 0)) return false
  const allowed = new Set(ids)
  const seenIdentities = new Set()
  const seenMediaIds = new Set()
  const valid = media.every((entry) => {
    const identity = entry?.[identityField]
    const mediaId = entry?.id
    if (!hasCompleteAniListMedia(entry) || !Number.isSafeInteger(identity) || identity <= 0 ||
        !allowed.has(identity) || seenMediaIds.has(mediaId) ||
        (!allowDuplicateIdentities && seenIdentities.has(identity))) return false
    seenMediaIds.add(mediaId)
    seenIdentities.add(identity)
    return true
  })
  return valid && (!requireEveryRequestedIdentity ||
    (seenIdentities.size === allowed.size && [...allowed].every((id) => seenIdentities.has(id))))
}

function anilistCandidateSummary (candidate) {
  return {
    id: Number(candidate?.id),
    idMal: Number(candidate?.idMal),
    title: {
      romaji: candidate?.title?.romaji ?? null,
      english: candidate?.title?.english ?? null,
      native: candidate?.title?.native ?? null,
      userPreferred: candidate?.title?.userPreferred ?? null
    },
    format: candidate?.format ?? null,
    status: candidate?.status ?? null,
    episodes: candidate?.episodes ?? null,
    startDate: {
      year: candidate?.startDate?.year ?? null,
      month: candidate?.startDate?.month ?? null,
      day: candidate?.startDate?.day ?? null
    }
  }
}

function hasExactKeys (value, expected) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const actual = Object.keys(value)
  return actual.length === expected.length && expected.every((key) => Object.prototype.hasOwnProperty.call(value, key))
}

function validCandidateSummary (candidate, malId) {
  if (!hasExactKeys(candidate, ['id', 'idMal', 'title', 'format', 'status', 'episodes', 'startDate']) ||
      !Number.isSafeInteger(candidate.id) || candidate.id <= 0 ||
      !Number.isSafeInteger(candidate.idMal) || candidate.idMal !== malId ||
      !hasExactKeys(candidate.title, ['romaji', 'english', 'native', 'userPreferred']) ||
      !Object.values(candidate.title).every((title) => title === null || typeof title === 'string') ||
      !Object.values(candidate.title).some((title) => typeof title === 'string' && !!title.trim()) ||
      !(candidate.format === null || typeof candidate.format === 'string') ||
      typeof candidate.status !== 'string' || !ANILIST_RELEASE_STATUSES.has(candidate.status) ||
      !(candidate.episodes === null || (Number.isSafeInteger(candidate.episodes) && candidate.episodes > 0)) ||
      !hasExactKeys(candidate.startDate, ['year', 'month', 'day'])) return false
  const { year, month, day } = candidate.startDate
  return (year === null || Number.isSafeInteger(year)) && (month === null || Number.isSafeInteger(month)) &&
    (day === null || Number.isSafeInteger(day))
}

function validFullDate (value) {
  if (!validYearMonth(value) || !Number.isSafeInteger(value?.day) || value.day < 1 || value.day > 31) return false
  const date = new Date(Date.UTC(value.year, value.month - 1, value.day))
  return date.getUTCFullYear() === value.year && date.getUTCMonth() + 1 === value.month && date.getUTCDate() === value.day
}

function episodeOneCandidateChoice (candidates, sourceStart) {
  if (!Array.isArray(candidates) || candidates.length < 2 || !validFullDate(sourceStart)) return null
  const fullDated = []
  for (const candidate of candidates) {
    if (validFullDate(candidate?.startDate)) {
      fullDated.push(candidate)
    } else if (candidate?.status !== 'NOT_YET_RELEASED') {
      return null
    }
  }
  if (!fullDated.length) return null
  const chronology = (candidate) => candidate.startDate.year * 10_000 + candidate.startDate.month * 100 + candidate.startDate.day
  const earliestValue = Math.min(...fullDated.map(chronology))
  const earliest = fullDated.filter((candidate) => chronology(candidate) === earliestValue)
  if (earliest.length !== 1) return null

  const dayMatches = fullDated.filter((candidate) =>
    candidate.startDate.year === sourceStart.year && candidate.startDate.month === sourceStart.month &&
    candidate.startDate.day === sourceStart.day)
  const monthMatches = fullDated.filter((candidate) =>
    candidate.startDate.year === sourceStart.year && candidate.startDate.month === sourceStart.month)
  const precision = dayMatches.length === 1 ? 'day' : (monthMatches.length === 1 ? 'month' : null)
  const selected = precision === 'day' ? dayMatches[0] : (precision === 'month' ? monthMatches[0] : null)
  return selected?.id === earliest[0].id ? { selected, precision } : null
}

// MAL's display buckets do not map one-for-one to AniList formats. In particular, MAL
// "Special" records include split OVA and music-video entries such as Persona 5 and Boku wa
// Robot-goshi. Keep the compatibility policy explicit; an unknown source label is evidence we
// do not understand, not permission to select a candidate by date alone.
const MAL_TYPE_TO_ANILIST_FORMATS = new Map([
  ['TV', new Set(['TV', 'TV_SHORT'])],
  ['TV SPECIAL', new Set(['SPECIAL'])],
  ['MOVIE', new Set(['MOVIE'])],
  ['OVA', new Set(['OVA'])],
  ['ONA', new Set(['ONA'])],
  ['SPECIAL', new Set(['SPECIAL', 'OVA', 'MUSIC'])],
  ['MUSIC', new Set(['MUSIC'])],
  ['CM', new Set(['SPECIAL', 'MUSIC'])],
  ['PV', new Set(['SPECIAL', 'MUSIC'])]
])

function normalizedMalType (value) {
  return typeof value === 'string'
    ? value.trim().toUpperCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ')
    : ''
}

function rankingSourceSummary (row) {
  return {
    title: row?.title,
    type: row?.type,
    episodes: row?.episodes,
    startDate: row?.startDate == null
      ? null
      : { year: row.startDate.year, month: row.startDate.month }
  }
}

function validEpisodeOneRankingSource (source) {
  return hasExactKeys(source, ['title', 'type', 'episodes', 'startDate']) &&
    typeof source.title === 'string' && !!source.title.trim() &&
    typeof source.type === 'string' && !!source.type.trim() &&
    MAL_TYPE_TO_ANILIST_FORMATS.has(normalizedMalType(source.type)) &&
    validMalRankingDetails(source) && validYearMonth(source.startDate)
}

function sameEpisodeOneRankingSource (left, right) {
  return validEpisodeOneRankingSource(left) && validEpisodeOneRankingSource(right) &&
    left.title === right.title && left.type === right.type && left.episodes === right.episodes &&
    left.startDate.year === right.startDate.year && left.startDate.month === right.startDate.month
}

function episodeOneSourceCompatible (source, candidates, selected) {
  if (!validEpisodeOneRankingSource(source) || !Array.isArray(candidates) || candidates.length < 2 || !selected) return false
  const compatibleFormats = MAL_TYPE_TO_ANILIST_FORMATS.get(normalizedMalType(source.type))
  if (!compatibleFormats?.has(selected.format)) return false
  if (source.episodes === null) return true
  if (selected.episodes !== null && selected.episodes > source.episodes) return false
  if (!candidates.every((candidate) => candidate.status === 'FINISHED' && candidate.episodes !== null)) return true

  let aggregateEpisodes = 0
  for (const candidate of candidates) {
    if (!Number.isSafeInteger(candidate.episodes) || aggregateEpisodes > Number.MAX_SAFE_INTEGER - candidate.episodes) return false
    aggregateEpisodes += candidate.episodes
  }
  return aggregateEpisodes === source.episodes
}

function validMalDetailStartEvidence (detail, malId) {
  if (!hasExactKeys(detail, ['version', 'endpoint', 'malId', 'fetchedAt', 'responseSha256', 'responseBody', 'airedText', 'startDate']) ||
      detail.version !== 'mal-anime-detail-start-v1' ||
      detail.endpoint !== `https://myanimelist.net/anime/${malId}` ||
      !Number.isSafeInteger(detail.malId) || detail.malId !== malId ||
      !validIsoTimestamp(detail.fetchedAt) || typeof detail.responseBody !== 'string' || !detail.responseBody ||
      typeof detail.responseSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(detail.responseSha256) ||
      detail.responseSha256 !== crypto.createHash('sha256').update(detail.responseBody).digest('hex') ||
      typeof detail.airedText !== 'string' || !detail.airedText.trim() ||
      !hasExactKeys(detail.startDate, ['year', 'month', 'day']) || !validFullDate(detail.startDate)) return false
  const identityIds = malAnimeIdentityIds(detail.responseBody)
  const parsed = parseMalAnimeDetailStart(detail.responseBody)
  return Array.isArray(identityIds) && identityIds.length > 0 && identityIds.every((id) => id === malId) &&
    parsed?.airedText === detail.airedText && JSON.stringify(parsed?.startDate) === JSON.stringify(detail.startDate)
}

function validStartDateMappingEvidence (evidence, malId, anilistId) {
  const candidates = evidence?.candidates
  const rankingSource = evidence?.rankingSource
  if (!hasExactKeys(evidence, ['version', 'source', 'projection', 'malId', 'selectedId', 'precision', 'rankingSource', 'sourceStart', 'detail', 'candidatesSha256', 'candidates']) ||
      evidence.version !== ANILIST_START_DATE_MAPPING_EVIDENCE_VERSION ||
      evidence?.source !== 'anilist_idMal_in_exhaustive' ||
      evidence?.projection !== 'mal_entry_episode_one' ||
      !Number.isSafeInteger(evidence.malId) || evidence.malId !== malId ||
      !Number.isSafeInteger(evidence.selectedId) || evidence.selectedId !== anilistId ||
      !['month', 'day'].includes(evidence?.precision) || !validEpisodeOneRankingSource(rankingSource) ||
      !validYearMonth(evidence?.sourceStart) || !hasExactKeys(evidence.sourceStart, ['year', 'month', 'day']) ||
      !Array.isArray(candidates) || candidates.length < 2 || typeof evidence.candidatesSha256 !== 'string' ||
      evidence?.candidatesSha256 !== crypto.createHash('sha256').update(JSON.stringify(candidates)).digest('hex')) return false
  let priorId = 0
  for (const candidate of candidates) {
    if (!validCandidateSummary(candidate, malId) || candidate.id <= priorId) return false
    priorId = candidate.id
  }
  if (!validFullDate(evidence.sourceStart) || !validMalDetailStartEvidence(evidence.detail, malId) ||
      JSON.stringify(evidence.detail.startDate) !== JSON.stringify(evidence.sourceStart) ||
      rankingSource.startDate.year !== evidence.sourceStart.year ||
      rankingSource.startDate.month !== evidence.sourceStart.month) return false
  const choice = episodeOneCandidateChoice(candidates, evidence.sourceStart)
  return choice?.selected?.id === anilistId && choice.precision === evidence.precision &&
    episodeOneSourceCompatible(rankingSource, candidates, choice.selected)
}

function startDateMappingResolution (row, candidates, detail) {
  const malId = row?.malId
  const rankingSource = rankingSourceSummary(row)
  if (!Number.isSafeInteger(malId) || malId <= 0 || !validEpisodeOneRankingSource(rankingSource) ||
      !Array.isArray(candidates) || candidates.length < 2 || !validMalDetailStartEvidence(detail, malId) ||
      detail.startDate.year !== rankingSource.startDate.year || detail.startDate.month !== rankingSource.startDate.month) return null
  const ordered = [...candidates].sort((left, right) => Number(left?.id) - Number(right?.id))
  const summaries = ordered.map(anilistCandidateSummary)
  if (summaries.some((candidate) => !validCandidateSummary(candidate, malId))) return null
  const sourceStart = { year: detail.startDate.year, month: detail.startDate.month, day: detail.startDate.day }
  const choice = episodeOneCandidateChoice(summaries, sourceStart)
  if (!choice || !episodeOneSourceCompatible(rankingSource, summaries, choice.selected)) return null
  const selectedId = choice.selected.id
  const media = ordered.find((candidate) => candidate.id === selectedId)
  const evidence = {
    version: ANILIST_START_DATE_MAPPING_EVIDENCE_VERSION,
    source: 'anilist_idMal_in_exhaustive',
    projection: 'mal_entry_episode_one',
    malId,
    selectedId,
    precision: choice.precision,
    rankingSource,
    sourceStart,
    detail,
    candidatesSha256: crypto.createHash('sha256').update(JSON.stringify(summaries)).digest('hex'),
    candidates: summaries
  }
  if (!media || !validStartDateMappingEvidence(evidence, malId, selectedId)) {
    throw new Error(`AniList start-date evidence malformed for MAL ${String(row?.malId || 'unknown')}`)
  }
  return { media, evidence }
}

/**
 * An `idMal_in` response is a convenience lookup, not an authority to pick one of two
 * candidates. Preserve a unique result as a target, an absent id as a fallback candidate,
 * and every 1:N result as an explicit ambiguity. A response that cannot be tied to this
 * request is still a protocol failure.
 */
function usableAniListByMalMedia (media, rows) {
  const ids = rows.map((row) => row?.malId)
  const validationOptions = { identityField: 'idMal', allowDuplicateIdentities: true }
  if (new Set(ids).size !== ids.length || ids.some((id) => !Number.isSafeInteger(id) || id <= 0) ||
      !validAniListBatchMedia(media, ids, validationOptions)) return null
  const requested = [...new Set(ids)]
  /** @type {Map<number, any[]>} */
  const candidatesByMal = new Map()
  for (const entry of media) {
    const malId = Number(entry?.idMal)
    const candidates = candidatesByMal.get(malId) || []
    candidates.push(entry)
    candidatesByMal.set(malId, candidates)
  }
  const usable = []
  const ambiguous = []
  for (const malId of requested) {
    const candidates = candidatesByMal.get(malId) || []
    if (!candidates.length) continue
    if (candidates.length !== 1) {
      ambiguous.push({
        malId,
        candidates: [...candidates].sort((left, right) => Number(left.id) - Number(right.id))
      })
      continue
    }
    usable.push(candidates[0])
  }
  return { media: usable, ambiguous }
}

function readCachedAniListBatch (file, ids, options) {
  const { kind, identityField, paginated = false } = options
  try {
    const cached = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (
      cached?.version !== ANILIST_BATCH_CACHE_VERSION ||
      cached?.projection !== ANILIST_MEDIA_PROJECTION ||
      cached?.fieldsSha256 !== ANILIST_MEDIA_FIELDS_SHA256 ||
      cached?.kind !== kind ||
      cached?.identityField !== identityField ||
      cached?.exhaustive !== true ||
      !Number.isSafeInteger(cached?.pageCount) || cached.pageCount < 1 ||
      !Array.isArray(cached.ids) ||
      cached.ids.length !== ids.length ||
      !cached.ids.every((id, i) => Number.isSafeInteger(id) && id === ids[i]) ||
      !Array.isArray(cached.media)
    ) return null
    if (!validAniListBatchMedia(cached.media, ids, options)) return null
    if (paginated && cached.pageCount !== Math.floor(cached.media.length / ANILIST_PAGE_SIZE) + 1) return null
    if (!paginated && cached.pageCount !== 1) return null
    return { media: cached.media, pageCount: cached.pageCount }
  } catch {
    return null
  }
}

function writeCachedAniListBatch (file, ids, media, options, pageCount = 1) {
  const { kind, identityField, paginated = false } = options
  if (!validAniListBatchMedia(media, ids, options) || !Number.isSafeInteger(pageCount) || pageCount < 1 ||
      (paginated && pageCount !== Math.floor(media.length / ANILIST_PAGE_SIZE) + 1) ||
      (!paginated && pageCount !== 1)) {
    throw new Error(`Refusing to cache malformed AniList ${kind} batch.`)
  }
  const tmp = `${file}.${process.pid}.tmp`
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(tmp, JSON.stringify({
    version: ANILIST_BATCH_CACHE_VERSION,
    projection: ANILIST_MEDIA_PROJECTION,
    fieldsSha256: ANILIST_MEDIA_FIELDS_SHA256,
    kind,
    identityField,
    exhaustive: true,
    pageCount,
    savedAt: new Date().toISOString(),
    ids,
    media
  }))
  fs.renameSync(tmp, file)
}

async function fetchAniListByMalIds (token, rows, cacheDir = '', malDetailCacheDir = '') {
  const malIds = rows.map((row) => row?.malId)
  if (!malIds.every((id) => Number.isSafeInteger(id) && id > 0) || new Set(malIds).size !== malIds.length) {
    throw new Error('AniList MAL mapping requires distinct native-integer MAL source ids.')
  }
  /** @type {Map<number, any>} */
  const byMal = new Map()
  /** @type {Map<number, any[]>} */
  const ambiguousByMal = new Map()
  /** @type {Map<number, any>} */
  const startDateEvidenceByMal = new Map()
  const chunk = ANILIST_PAGE_SIZE
  const batches = Math.ceil(malIds.length / chunk)
  for (let i = 0; i < malIds.length; i += chunk) {
    const sliceRows = rows.slice(i, i + chunk)
    const slice = sliceRows.map((row) => row.malId)
    const n = Math.floor(i / chunk) + 1
    const cacheOptions = {
      kind: 'mal',
      identityField: 'idMal',
      allowDuplicateIdentities: true,
      paginated: true
    }
    const cacheFile = cacheDir ? batchCachePath(cacheDir, slice, n, cacheOptions.kind) : ''
    let cached = cacheFile ? readCachedAniListBatch(cacheFile, slice, cacheOptions) : null
    const fromCache = !!cached
    if (!cached) {
      const media = []
      let pageCount = 0
      for (let page = 1; page <= ANILIST_MAX_MAPPING_PAGES; page++) {
        const res = await alGraphql(token, `
          query ($ids: [Int], $page: Int!) {
            Page(page: $page, perPage: ${ANILIST_PAGE_SIZE}) {
              media(idMal_in: $ids, type: ANIME) { ${MEDIA_FIELDS} }
            }
          }
        `, { ids: slice, page })
        const pageMedia = res?.data?.Page?.media
        if (!Array.isArray(pageMedia) || pageMedia.length > ANILIST_PAGE_SIZE) {
          throw new TransientUpstreamError(`AniList batch ${n}/${batches} page ${page} returned a malformed response; retry export.`)
        }
        media.push(...pageMedia)
        pageCount = page
        if (pageMedia.length < ANILIST_PAGE_SIZE) break
        if (page === ANILIST_MAX_MAPPING_PAGES) {
          throw new TransientUpstreamError(`AniList batch ${n}/${batches} exceeded ${ANILIST_MAX_MAPPING_PAGES} mapping pages; refusing a truncated identity set.`)
        }
        await sleep(700)
      }
      if (!validAniListBatchMedia(media, slice, cacheOptions)) {
        throw new TransientUpstreamError(`AniList batch ${n}/${batches} returned incomplete, out-of-request, or duplicate media records; retry export.`)
      }
      cached = { media, pageCount }
      if (cacheFile) writeCachedAniListBatch(cacheFile, slice, media, cacheOptions, pageCount)
    }
    const normalized = usableAniListByMalMedia(cached.media, sliceRows)
    if (!normalized) {
      throw new TransientUpstreamError(`AniList batch ${n}/${batches} contains invalid exhaustive MAL candidates; retry export.`)
    }
    for (const m of normalized.media) {
      if (m?.idMal) byMal.set(Number(m.idMal), m)
    }
    for (const ambiguity of normalized.ambiguous) {
      ambiguousByMal.set(Number(ambiguity.malId), ambiguity.candidates)
    }
    if (n % 10 === 0 || n === batches) {
      console.log(`  AniList batch ${n}/${batches} · mapped=${byMal.size}/${malIds.length} · ambiguous=${ambiguousByMal.size}${fromCache ? ' (checkpoint)' : ''}`)
    }
    if (!fromCache && i + chunk < malIds.length) await sleep(700)
  }
  const rowByMal = new Map(rows.map((row) => [row.malId, row]))
  for (const [malId, candidates] of [...ambiguousByMal]) {
    const row = rowByMal.get(malId)
    const detail = await fetchMalDetailStart(row, malDetailCacheDir)
    if (!detail) continue
    const resolution = startDateMappingResolution(row, candidates, detail)
    if (!resolution) continue
    byMal.set(malId, resolution.media)
    startDateEvidenceByMal.set(malId, resolution.evidence)
    ambiguousByMal.delete(malId)
    console.log(`  MAL ${malId}: ${resolution.evidence.precision}-precision episode-one date selected AniList ${resolution.media.id} from ${candidates.length} candidates`)
  }
  return { mapped: byMal, ambiguous: ambiguousByMal, startDateEvidence: startDateEvidenceByMal }
}

/**
 * ani.zip gives us a durable MAL → AniList identity bridge for entries that AniList's
 * `idMal_in` endpoint misses.  It is not, however, a sufficient benchmark oracle: fetch the
 * canonical AniList record by that exact id so titles, status, dates, and typed relations are
 * frozen from the same source as every other target.
 */
async function fetchAniListByIds (token, anilistIds, cacheDir = '') {
  /** @type {Map<number, any>} */
  const byId = new Map()
  const chunk = ANILIST_PAGE_SIZE
  const batches = Math.ceil(anilistIds.length / chunk)
  for (let i = 0; i < anilistIds.length; i += chunk) {
    const slice = anilistIds.slice(i, i + chunk)
    const n = Math.floor(i / chunk) + 1
    const cacheOptions = {
      kind: 'anilist',
      identityField: 'id',
      requireEveryRequestedIdentity: true,
      paginated: false
    }
    const cacheFile = cacheDir ? batchCachePath(cacheDir, slice, n, cacheOptions.kind) : ''
    let cached = cacheFile ? readCachedAniListBatch(cacheFile, slice, cacheOptions) : null
    const fromCache = !!cached
    if (!cached) {
      const res = await alGraphql(token, `
        query ($ids: [Int]) {
          Page(page: 1, perPage: ${ANILIST_PAGE_SIZE}) {
            media(id_in: $ids, type: ANIME) { ${MEDIA_FIELDS} }
          }
        }
      `, { ids: slice })
      const media = res?.data?.Page?.media
      if (!validAniListBatchMedia(media, slice, cacheOptions)) {
        throw new TransientUpstreamError(`AniList fallback-metadata batch ${n}/${batches} returned incomplete, out-of-request, or duplicate strict metadata; retry export.`)
      }
      cached = { media, pageCount: 1 }
      if (cacheFile) writeCachedAniListBatch(cacheFile, slice, media, cacheOptions, 1)
    }
    for (const mediaEntry of cached.media) {
      if (mediaEntry?.id) byId.set(Number(mediaEntry.id), mediaEntry)
    }
    console.log(`  AniList fallback metadata batch ${n}/${batches} · pinned=${byId.size}/${anilistIds.length}${fromCache ? ' (checkpoint)' : ''}`)
    if (!fromCache && i + chunk < anilistIds.length) await sleep(700)
  }
  return byId
}

function anizipFallbackCachePath (cacheDir, malId) {
  return path.join(cacheDir, `${Number(malId)}.json`)
}

function anizipHttpNotFoundReceipt (body) {
  return { httpStatus: 404, body: String(body) }
}

function isAnizipHttpNotFoundReceipt (response) {
  return !!response && typeof response === 'object' && !Array.isArray(response) &&
    Object.keys(response).length === 2 && response.httpStatus === 404 && typeof response.body === 'string'
}

function hasAnizipMappingPayload (response, malId) {
  const mappings = response?.mappings
  return !!response && typeof response === 'object' && !Array.isArray(response) &&
    !Object.prototype.hasOwnProperty.call(response, 'httpStatus') &&
    !!mappings && typeof mappings === 'object' && !Array.isArray(mappings) &&
    Number.isSafeInteger(mappings.mal_id) && mappings.mal_id === Number(malId)
}

function hasAnizipNoMappingPayload (response, malId) {
  return hasAnizipMappingPayload(response, malId) && response.mappings.anilist_id == null
}

function anizipResolutionRecord (malId, response) {
  const httpNotFound = isAnizipHttpNotFoundReceipt(response)
  const canonicalMappingPayload = hasAnizipMappingPayload(response, malId)
  const id = Number(response?.mappings?.anilist_id)
  const mapped = !httpNotFound && canonicalMappingPayload && Number.isSafeInteger(id) && id > 0
  if (!mapped && !httpNotFound && !hasAnizipNoMappingPayload(response, malId)) {
    throw new Error(`ani.zip mapping response for MAL ${Number(malId)} has no canonical mapping or no-map payload`)
  }
  return {
    version: ANIZIP_FALLBACK_CACHE_VERSION,
    endpoint: `${ANIZIP}/mappings?mal_id=${Number(malId)}`,
    malId: Number(malId),
    outcome: mapped ? 'mapped' : 'unmapped',
    anilistId: mapped ? id : null,
    // A successful JSON no-map and the endpoint's canonical 404 are named exclusions,
    // never swallowed transport or server failures.
    reason: mapped ? null : (httpNotFound ? 'ani_zip_http_404' : 'ani_zip_no_valid_anilist_id'),
    responseSha256: crypto.createHash('sha256').update(JSON.stringify(response)).digest('hex'),
    response
  }
}

function validAnizipResolutionRecord (record, malId) {
  if (
    record?.version !== ANIZIP_FALLBACK_CACHE_VERSION ||
    Number(record?.malId) !== Number(malId) ||
    record?.endpoint !== `${ANIZIP}/mappings?mal_id=${Number(malId)}` ||
    !['mapped', 'unmapped'].includes(record?.outcome) ||
    record?.responseSha256 !== crypto.createHash('sha256').update(JSON.stringify(record?.response)).digest('hex')
  ) return false
  const httpNotFound = isAnizipHttpNotFoundReceipt(record.response)
  const mappedId = Number(record?.response?.mappings?.anilist_id)
  if (record.outcome === 'mapped') {
    return !httpNotFound && hasAnizipMappingPayload(record.response, malId) &&
      Number.isSafeInteger(mappedId) && mappedId > 0 && Number(record.anilistId) === mappedId && record.reason == null
  }
  if (httpNotFound) return record.anilistId == null && record.reason === 'ani_zip_http_404'
  return hasAnizipNoMappingPayload(record.response, malId) && record.anilistId == null && record.reason === 'ani_zip_no_valid_anilist_id'
}

function readCachedAnizipResolution (cacheDir, malId) {
  if (!cacheDir) return null
  try {
    const record = JSON.parse(fs.readFileSync(anizipFallbackCachePath(cacheDir, malId), 'utf8'))
    return validAnizipResolutionRecord(record, malId) ? record : null
  } catch {
    return null
  }
}

function writeCachedAnizipResolution (cacheDir, record) {
  if (!cacheDir) return
  const file = anizipFallbackCachePath(cacheDir, record.malId)
  const tmp = `${file}.${process.pid}.tmp`
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(tmp, JSON.stringify(record, null, 2))
  fs.renameSync(tmp, file)
}

function anizipFallbackTransportError (malId, error) {
  // fetchJson has already classified exhausted 429/5xx/network/timeout retries. Preserve
  // that class so the launcher receives exit 75 and resumes the checkpoint later.
  if (error instanceof TransientUpstreamError) return error
  return new Error(
    `ani.zip resolver transport failed for MAL ${malId}; aborting rather than mark it unmapped: ${error?.message || error}`,
    { cause: error }
  )
}

/**
 * Ani.zip is a fallback identity resolver, not an availability hint. Every requested MAL id
 * ends in a hash-pinned mapped/unmapped response, while a transport failure aborts the export
 * so a temporary outage cannot quietly shrink the certified denominator.
 */
async function anizipFallback (malIds, cacheDir = '') {
  /** @type {Map<number, { anilistId: number, mappings: any, evidence: any }>} */
  const mapped = new Map()
  /** @type {Map<number, any>} */
  const unmapped = new Map()
  let checkpoints = 0
  for (let index = 0; index < malIds.length; index++) {
    const malId = Number(malIds[index])
    let record = readCachedAnizipResolution(cacheDir, malId)
    const fromCache = !!record
    if (!record) {
      let response
      try {
        response = await fetchJson(`${ANIZIP}/mappings?mal_id=${malId}`, {
          retries: 4,
          notFoundReceipt: anizipHttpNotFoundReceipt
        })
      } catch (error) {
        throw anizipFallbackTransportError(malId, error)
      }
      record = anizipResolutionRecord(malId, response)
      writeCachedAnizipResolution(cacheDir, record)
    } else {
      checkpoints++
    }
    if (record.outcome === 'mapped') {
      mapped.set(malId, { anilistId: record.anilistId, mappings: record.response, evidence: record })
    } else {
      unmapped.set(malId, record)
    }
    if ((index + 1) % 25 === 0 || index + 1 === malIds.length) {
      console.log(`  ani.zip fallback ${index + 1}/${malIds.length} · recovered=${mapped.size} · explicit-unmapped=${unmapped.size}${checkpoints ? ` · checkpoint=${checkpoints}` : ''}`)
    }
    if (!fromCache) await sleep(120)
  }
  return { mapped, unmapped }
}

/**
 * Nobody has watched anything here, and that is deliberate: the probe asks for episode 1
 * of every entry regardless (`probeEpisode` is a constant), so a synthetic list status only
 * has to be one that means "not started".
 */
function entryFromAni (m, popularity, { malMapping = null } = {}) {
  return {
    id: m.id,
    idMal: m.idMal ?? popularity.malId ?? null,
    format: m.format,
    mediaStatus: String(m.status || '').toUpperCase() || null,
    listStatus: 'PLANNING',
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
    endDate: m.endDate || null,
    relations: m.relations || null,
    // Every ranked MAL target names the route that established its AniList identity.
    malMapping,
    // Kept so a coverage report can bucket by popularity — a miss in the top 100 and a miss
    // at 9,800 are not the same result and should never average together silently.
    malRank: popularity.rank,
    malRawRank: popularity.rawRank,
    malMembers: popularity.members,
    malTitle: popularity.title,
    malType: popularity.type,
    malEpisodes: popularity.episodes,
    malStartDate: popularity.startDate
  }
}

function aniZipMappingEvidence (hit, row, media) {
  const response = hit?.mappings
  const malId = Number(row?.malId)
  const anilistId = Number(media?.id)
  const mappedMalId = Number(response?.mappings?.mal_id)
  const mappedId = Number(response?.mappings?.anilist_id)
  if (!Number.isSafeInteger(malId) || malId <= 0 || !Number.isSafeInteger(anilistId) || anilistId <= 0 ||
      mappedMalId !== malId || mappedId !== anilistId) {
    throw new Error(`ani.zip fallback identity malformed for MAL ${String(row?.malId || 'unknown')}`)
  }
  return {
    version: 'ani-zip-mapping-v1',
    endpoint: `${ANIZIP}/mappings?mal_id=${malId}`,
    malId,
    anilistId,
    responseSha256: crypto.createHash('sha256').update(JSON.stringify(response)).digest('hex'),
    response
  }
}

function nativeMalMapping (row, media, startDateEvidence = null) {
  const malId = row?.malId
  const anilistId = media?.id
  if (!Number.isSafeInteger(malId) || malId <= 0 || !Number.isSafeInteger(anilistId) || anilistId <= 0 ||
      !Number.isSafeInteger(media?.idMal) || media.idMal !== malId) {
    throw new Error(`AniList native MAL identity malformed for MAL ${String(row?.malId || 'unknown')}`)
  }
  if (startDateEvidence) {
    if (!validStartDateMappingEvidence(startDateEvidence, malId, anilistId) ||
        !sameEpisodeOneRankingSource(startDateEvidence.rankingSource, rankingSourceSummary(row))) {
      throw new Error(`AniList start-date identity malformed for MAL ${String(row?.malId || 'unknown')}`)
    }
    return {
      version: 'mal-mapping-v1',
      status: 'mapped',
      route: 'anilist_idMal_episode_one_start_date',
      malId,
      anilistId,
      evidence: startDateEvidence
    }
  }
  const candidate = { id: anilistId, idMal: media.idMal }
  return {
    version: 'mal-mapping-v1',
    status: 'mapped',
    route: 'anilist_idMal_unique',
    malId,
    anilistId,
    evidence: {
      version: 'anilist-idmal-unique-v1',
      source: 'anilist_idMal_in_exhaustive',
      candidate,
      candidateSha256: crypto.createHash('sha256').update(JSON.stringify(candidate)).digest('hex')
    }
  }
}

function fallbackMalMapping (hit, row, media) {
  const evidence = aniZipMappingEvidence(hit, row, media)
  return {
    version: 'mal-mapping-v1',
    status: 'mapped',
    route: 'ani_zip_unique',
    malId: evidence.malId,
    anilistId: evidence.anilistId,
    evidence
  }
}

function validMalMapping (mapping, entry) {
  const malId = Number(entry?.idMal)
  const anilistId = Number(entry?.id)
  if (!Number.isSafeInteger(malId) || malId <= 0 || !Number.isSafeInteger(anilistId) || anilistId <= 0 ||
      mapping?.version !== 'mal-mapping-v1' || mapping?.status !== 'mapped' ||
      Number(mapping?.malId) !== malId || Number(mapping?.anilistId) !== anilistId) return false
  const evidence = mapping?.evidence
  if (mapping?.route === 'anilist_idMal_unique') {
    const candidate = evidence?.candidate
    return evidence?.version === 'anilist-idmal-unique-v1' &&
      evidence?.source === 'anilist_idMal_in_exhaustive' &&
      Number(candidate?.id) === anilistId && Number(candidate?.idMal) === malId &&
      evidence?.candidateSha256 === crypto.createHash('sha256').update(JSON.stringify(candidate)).digest('hex')
  }
  if (mapping?.route === 'anilist_idMal_episode_one_start_date') {
    const entrySource = {
      title: entry?.malTitle,
      type: entry?.malType,
      episodes: entry?.malEpisodes,
      startDate: entry?.malStartDate
    }
    return validStartDateMappingEvidence(evidence, malId, anilistId) &&
      sameEpisodeOneRankingSource(evidence.rankingSource, entrySource)
  }
  if (mapping?.route !== 'ani_zip_unique' || evidence?.version !== 'ani-zip-mapping-v1') return false
  return evidence.endpoint === `${ANIZIP}/mappings?mal_id=${malId}` &&
    evidence.responseSha256 === crypto.createHash('sha256').update(JSON.stringify(evidence.response)).digest('hex') &&
    Number(evidence.response?.mappings?.mal_id) === malId &&
    Number(evidence.response?.mappings?.anilist_id) === anilistId
}

function anilistAmbiguityRecord (malId, candidates) {
  const id = Number(malId)
  const ordered = [...(Array.isArray(candidates) ? candidates : [])]
    .sort((left, right) => Number(left?.id) - Number(right?.id))
  if (!Number.isSafeInteger(id) || id <= 0 || ordered.length < 2 ||
      !validAniListBatchMedia(ordered, [id], { identityField: 'idMal', allowDuplicateIdentities: true })) {
    throw new Error(`AniList ambiguity evidence malformed for MAL ${String(malId || 'unknown')}`)
  }
  return {
    version: 'anilist-idmal-ambiguity-v1',
    source: 'anilist_idMal_in_exhaustive',
    outcome: 'ambiguous',
    malId: id,
    reason: 'anilist_idMal_one_to_many',
    candidateIds: ordered.map((candidate) => Number(candidate.id)),
    candidatesSha256: crypto.createHash('sha256').update(JSON.stringify(ordered)).digest('hex'),
    candidates: ordered
  }
}

function validAnilistAmbiguityRecord (record, malId) {
  const candidates = record?.candidates
  const candidateIds = Array.isArray(candidates) ? candidates.map((candidate) => Number(candidate?.id)) : []
  return record?.version === 'anilist-idmal-ambiguity-v1' &&
    record?.source === 'anilist_idMal_in_exhaustive' &&
    record?.outcome === 'ambiguous' &&
    Number(record?.malId) === Number(malId) &&
    record?.reason === 'anilist_idMal_one_to_many' &&
    Array.isArray(candidates) && candidates.length > 1 &&
    validAniListBatchMedia(candidates, [malId], { identityField: 'idMal', allowDuplicateIdentities: true }) &&
    Array.isArray(record?.candidateIds) && record.candidateIds.length === candidateIds.length &&
    record.candidateIds.every((id, index) => Number(id) === candidateIds[index]) &&
    record?.candidatesSha256 === crypto.createHash('sha256').update(JSON.stringify(candidates)).digest('hex')
}

/**
 * A strict top-N certificate must account for every source rank exactly once: an AniList
 * target, an explicitly pinned no-map response, or a quarantined 1:N mapping. The source
 * rows themselves are the denominator, so a dropped popular title cannot disappear behind
 * a second caller-supplied count.
 */
function topMALUniverseIssues (top, entries, unmapped, fallbackUnmapped, ambiguous = []) {
  const issues = []
  if (!validCompactTopRows(top)) issues.push('source_rows_invalid')
  const sourceById = new Map(top.map((row) => [Number(row.malId), row]))
  const sourceRanks = new Set(top.map((row) => Number(row.rank)))
  const accountedIds = new Set()
  const accountedRanks = new Set()
  for (const entry of entries) {
    const malId = Number(entry?.idMal)
    const rank = Number(entry?.malRank)
    const rawRank = Number(entry?.malRawRank)
    const source = sourceById.get(malId)
    if (!source || source.rank !== rank || source.rawRank !== rawRank || accountedIds.has(malId) || accountedRanks.has(rank)) {
      issues.push(`entry_source_partition_invalid:${entry?.id ?? 'unknown'}`)
      continue
    }
    accountedIds.add(malId)
    accountedRanks.add(rank)
  }
  for (const row of unmapped) {
    const malId = Number(row?.malId)
    const rank = Number(row?.rank)
    const rawRank = Number(row?.rawRank)
    const source = sourceById.get(malId)
    const evidence = fallbackUnmapped.get(malId)
    if (!source || source.rank !== rank || source.rawRank !== rawRank || accountedIds.has(malId) || accountedRanks.has(rank) ||
        !validAnizipResolutionRecord(evidence, malId) || evidence.outcome !== 'unmapped') {
      issues.push(`unmapped_source_partition_invalid:${malId || 'unknown'}`)
      continue
    }
    accountedIds.add(malId)
    accountedRanks.add(rank)
  }
  for (const row of ambiguous) {
    const malId = Number(row?.malId)
    const rank = Number(row?.rank)
    const rawRank = Number(row?.rawRank)
    const source = sourceById.get(malId)
    if (!source || source.rank !== rank || source.rawRank !== rawRank || accountedIds.has(malId) || accountedRanks.has(rank) ||
        !validAnilistAmbiguityRecord(row?.anilistResolution, malId)) {
      issues.push(`ambiguous_source_partition_invalid:${malId || 'unknown'}`)
      continue
    }
    accountedIds.add(malId)
    accountedRanks.add(rank)
  }
  if (accountedIds.size !== top.length || accountedRanks.size !== top.length ||
      [...sourceById.keys()].some((id) => !accountedIds.has(id)) ||
      [...sourceRanks].some((rank) => !accountedRanks.has(rank))) {
    issues.push('source_universe_not_exhaustively_partitioned')
  }
  return issues
}

/** Regression cover for the cache/provenance facts that make a top-MAL export certifiable. */
async function exporterSelftest () {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-mal-export-selftest-'))
  try {
    assert.equal(validYearMonth({ year: '2025', month: 8 }), false, 'numeric strings are not source facts')
    assert.equal(validMalRankingDetails({ episodes: 1, startDate: { year: 2025, month: 8, day: 1 } }), false,
      'ranking start dates have an exact month-precision shape')
    assert.equal(isRetryableAniListResponse(429, '', false), true)
    assert.equal(isRetryableAniListResponse(502, '', false), true)
    assert.equal(isRetryableAniListResponse(400, 'Invalid token', false), false,
      'a token rejected on the first request is a deterministic credential error')
    assert.equal(isRetryableAniListResponse(400, 'Invalid token', true), true,
      'a token rejection immediately after a transient response must preserve checkpoint retry')
    const media = {
      id: 101,
      idMal: 202,
      format: 'TV',
      status: 'FINISHED',
      episodes: 1,
      startDate: { year: 2000, month: 1, day: 1 },
      title: { romaji: 'Fixture' },
      relations: { edges: [{ relationType: 'SEQUEL', node: { id: 102, type: 'ANIME' } }] }
    }
    const sourceRow = (malId, overrides = {}) => ({
      malId,
      rank: 1,
      rawRank: 1,
      members: 1_000,
      title: 'Fixture',
      type: 'TV',
      episodes: 1,
      startDate: { year: 2000, month: 1 },
      ...overrides
    })
    const ids = [202]
    const options = { kind: 'mal', identityField: 'idMal', allowDuplicateIdentities: true, paginated: true }
    const file = batchCachePath(dir, ids, 1, options.kind)
    // A historic cache has matching ids but no status/end-date/type-projection contract.
    fs.writeFileSync(file, JSON.stringify({ version: 1, malIds: ids, media }))
    assert.equal(readCachedAniListBatch(file, ids, options), null)
    writeCachedAniListBatch(file, ids, [media], options)
    assert.deepEqual(readCachedAniListBatch(file, ids, options), { media: [media], pageCount: 1 })
    const stale = JSON.parse(fs.readFileSync(file, 'utf8'))
    stale.fieldsSha256 = 'not-the-current-projection'
    fs.writeFileSync(file, JSON.stringify(stale))
    assert.equal(readCachedAniListBatch(file, ids, options), null)
    assert.equal(hasCompleteAniListMedia({ ...media, status: null }), false)
    assert.equal(hasCompleteAniListMedia({ ...media, status: 'finished' }), false, 'AniList statuses remain exact native enum values')
    assert.equal(hasCompleteAniListMedia({ ...media, relations: null }), false)
    assert.equal(hasCompleteAniListMedia({ ...media, title: {} }), false)
    assert.equal(hasCompleteAniListMedia({ ...media, title: { romaji: 123 } }), false, 'AniList titles cannot be coerced into strings')
    assert.equal(validAniListBatchMedia([media], ids, options), true)
    assert.equal(validAniListBatchMedia([{ ...media, idMal: 999 }], ids, options), false)
    assert.equal(validAniListBatchMedia([media, { ...media, id: 103 }], ids, options), true)
    const fallbackOptions = { kind: 'anilist', identityField: 'id', requireEveryRequestedIdentity: true }
    assert.equal(validAniListBatchMedia([media], [101], fallbackOptions), true)
    assert.equal(validAniListBatchMedia([media], [101, 102], fallbackOptions), false, 'an exact-id checkpoint cannot omit a requested id')
    assert.throws(
      () => writeCachedAniListBatch(path.join(dir, 'partial-exact.json'), [101, 102], [media], fallbackOptions),
      /Refusing to cache malformed AniList/
    )
    assert.equal(validAniListBatchMedia([media, { ...media, idMal: 303 }], [101], fallbackOptions), false)
    // A live AniList idMal_in response returned two records for MAL 24151. Batch
    // normalization must preserve the complete 1:N set; only the later direct-MAL
    // detail pass is allowed to choose the episode-one projection.
    const earlyOva = {
      ...media,
      id: 20_837,
      idMal: 24_151,
      title: { romaji: 'Ao Haru Ride: unwritten' },
      format: 'OVA',
      startDate: { year: 2014, month: 8, day: 25 }
    }
    const lateOva = {
      ...media,
      id: 20_900,
      idMal: 24_151,
      title: { romaji: 'Ao Haru Ride PAGE.13' },
      format: 'OVA',
      startDate: { year: 2014, month: 12, day: 12 }
    }
    const ovaSource = sourceRow(24_151, {
      title: 'Ao Haru Ride OVA',
      type: 'OVA',
      episodes: 2,
      startDate: { year: 2014, month: 8 }
    })
    const ambiguousBatch = usableAniListByMalMedia([lateOva, earlyOva], [ovaSource, sourceRow(60_636)])
    assert.deepEqual(Object.keys(ambiguousBatch), ['media', 'ambiguous'])
    assert.deepEqual(ambiguousBatch.media, [])
    assert.deepEqual(ambiguousBatch.ambiguous.map((row) => row.malId), [24_151])
    assert.deepEqual(ambiguousBatch.ambiguous[0].candidates.map((candidate) => candidate.id), [20_837, 20_900])

    const detailDir = path.join(dir, 'mal-detail')
    const ovaDetailHtml = `<html><head>
      <link rel="canonical" href="https://myanimelist.net/anime/24151/Ao_Haru_Ride_OVA">
      <meta property="og:url" content="https://myanimelist.net/anime/24151/Ao_Haru_Ride_OVA">
    </head><div><span class="dark_text">Aired:</span> Aug 25, 2014 to Dec 12, 2014 </div></html>`
    const ovaDetailEvidence = writeCachedMalDetailStart(detailDir, 24_151, ovaDetailHtml, '2026-09-05T00:00:00.000Z')
    const dateResolved = startDateMappingResolution(ovaSource, [lateOva, earlyOva], ovaDetailEvidence)
    assert.equal(dateResolved?.media.id, 20_837, 'Ao Haru Ride resolves to the actual earliest episode-one candidate')
    const startDateEvidence = dateResolved.evidence
    assert.deepEqual(Object.keys(startDateEvidence), [
      'version', 'source', 'projection', 'malId', 'selectedId', 'precision', 'rankingSource', 'sourceStart', 'detail', 'candidatesSha256', 'candidates'
    ])
    assert.equal(startDateEvidence.version, ANILIST_START_DATE_MAPPING_EVIDENCE_VERSION)
    assert.equal(startDateEvidence.projection, 'mal_entry_episode_one')
    assert.equal(startDateEvidence.precision, 'day')
    assert.deepEqual(startDateEvidence.rankingSource, {
      title: 'Ao Haru Ride OVA',
      type: 'OVA',
      episodes: 2,
      startDate: { year: 2014, month: 8 }
    })
    assert.deepEqual(startDateEvidence.sourceStart, { year: 2014, month: 8, day: 25 })
    assert.deepEqual(startDateEvidence.detail, ovaDetailEvidence)
    assert.equal(startDateEvidence.selectedId, 20_837)
    assert.deepEqual(startDateEvidence.candidates.map((candidate) => candidate.id), [20_837, 20_900],
      'candidate evidence is complete and sorted independently of response order')
    assert.deepEqual(Object.keys(startDateEvidence.candidates[0]), [
      'id', 'idMal', 'title', 'format', 'status', 'episodes', 'startDate'
    ])
    assert.equal(
      startDateEvidence.candidatesSha256,
      crypto.createHash('sha256').update(JSON.stringify(startDateEvidence.candidates)).digest('hex')
    )
    assert.equal(validStartDateMappingEvidence(startDateEvidence, 24_151, 20_837), true)
    const extraEvidenceKey = { ...startDateEvidence, guessed: false }
    assert.equal(validStartDateMappingEvidence(extraEvidenceKey, 24_151, 20_837), false, 'mapping evidence has an exact schema')
    const stringCandidateId = structuredClone(startDateEvidence)
    stringCandidateId.candidates[0].id = String(stringCandidateId.candidates[0].id)
    stringCandidateId.candidatesSha256 = crypto.createHash('sha256').update(JSON.stringify(stringCandidateId.candidates)).digest('hex')
    assert.equal(validStartDateMappingEvidence(stringCandidateId, 24_151, 20_837), false, 'candidate numeric strings are rejected even with a matching hash')
    const forgedCandidateStatus = structuredClone(startDateEvidence)
    forgedCandidateStatus.candidates[0].status = 'FINSHED'
    forgedCandidateStatus.candidatesSha256 = crypto.createHash('sha256').update(JSON.stringify(forgedCandidateStatus.candidates)).digest('hex')
    assert.equal(validStartDateMappingEvidence(forgedCandidateStatus, 24_151, 20_837), false,
      'candidate evidence requires an exact known AniList status even when the date is complete')
    const forgedEmptyTitles = structuredClone(startDateEvidence)
    forgedEmptyTitles.candidates[0].title = { romaji: null, english: null, native: null, userPreferred: '   ' }
    forgedEmptyTitles.candidatesSha256 = crypto.createHash('sha256').update(JSON.stringify(forgedEmptyTitles.candidates)).digest('hex')
    assert.equal(validStartDateMappingEvidence(forgedEmptyTitles, 24_151, 20_837), false,
      'candidate evidence preserves the nonempty native title invariant')
    const dateMapping = nativeMalMapping(ovaSource, earlyOva, startDateEvidence)
    assert.equal(dateMapping.route, 'anilist_idMal_episode_one_start_date')
    const dateEntry = entryFromAni(earlyOva, ovaSource, { malMapping: dateMapping })
    assert.equal(validMalMapping(dateMapping, dateEntry), true)
    assert.equal(dateEntry.malTitle, 'Ao Haru Ride OVA')
    assert.equal(dateEntry.malEpisodes, 2)
    assert.deepEqual(dateEntry.malStartDate, { year: 2014, month: 8 })
    const forgedDateEvidence = structuredClone(startDateEvidence)
    forgedDateEvidence.selectedId = 20_900
    assert.equal(validStartDateMappingEvidence(forgedDateEvidence, 24_151, 20_900), false,
      'a later aggregate episode cannot be forged as the episode-one projection')
    assert.equal(startDateMappingResolution(ovaSource, [earlyOva, lateOva], null), null,
      'every 1:N resolution requires direct MAL detail')

    const laterDetailHtml = ovaDetailHtml.replace('Aug 25, 2014 to Dec 12, 2014', 'Dec 12, 2014')
    const laterDetail = writeCachedMalDetailStart(detailDir, 24_151, laterDetailHtml, '2026-09-05T00:00:00.000Z')
    const laterSource = sourceRow(24_151, { title: 'Ao Haru Ride OVA', type: 'OVA', episodes: 2, startDate: { year: 2014, month: 12 } })
    assert.equal(startDateMappingResolution(laterSource, [earlyOva, lateOva], laterDetail), null,
      'an exact match to a later candidate cannot override the unique chronological earliest candidate')
    const forgedLaterEvidence = structuredClone(startDateEvidence)
    forgedLaterEvidence.selectedId = lateOva.id
    forgedLaterEvidence.rankingSource.startDate = { year: 2014, month: 12 }
    forgedLaterEvidence.sourceStart = { year: 2014, month: 12, day: 12 }
    forgedLaterEvidence.detail = laterDetail
    assert.equal(validStartDateMappingEvidence(forgedLaterEvidence, 24_151, lateOva.id), false,
      'the evidence validator independently rejects a complete but non-earliest candidate')

    const milgramId = 47_794
    const milgramSource = sourceRow(milgramId, {
      title: 'MILGRAM',
      type: 'Music',
      episodes: null,
      startDate: { year: 2020, month: 5 }
    })
    const milgramEarly = {
      ...media,
      id: 128_862,
      idMal: milgramId,
      title: { romaji: 'MILGRAM' },
      format: 'MUSIC',
      episodes: 11,
      startDate: { year: 2020, month: 5, day: 15 }
    }
    const milgramLater = {
      ...media,
      id: 154_020,
      idMal: milgramId,
      title: { romaji: 'MILGRAM Second Season' },
      format: 'MUSIC',
      episodes: 10,
      startDate: { year: 2022, month: 8, day: 24 }
    }
    const milgramHtml = `<html><head><link rel="canonical" href="https://myanimelist.net/anime/${milgramId}/MILGRAM"></head>
      <div><span class="dark_text">Aired:</span> May 1, 2020 to ? </div></html>`
    const milgramDetail = writeCachedMalDetailStart(detailDir, milgramId, milgramHtml, '2026-09-05T00:00:00.000Z')
    const milgramResolution = startDateMappingResolution(milgramSource, [milgramLater, milgramEarly], milgramDetail)
    assert.equal(milgramResolution?.media.id, milgramEarly.id, 'a direct-MAL day may use the unique matching AniList month')
    assert.equal(milgramResolution?.evidence.precision, 'month')
    assert.equal(validStartDateMappingEvidence(milgramResolution?.evidence, milgramId, milgramEarly.id), true)

    const bokuId = 36_542
    const bokuSource = sourceRow(bokuId, {
      title: 'Boku wa Robot-goshi no Kimi ni Koi wo Suru',
      type: 'Special',
      episodes: 1,
      startDate: { year: 2017, month: 10 }
    })
    const bokuMusic = {
      ...media,
      id: 119_779,
      idMal: bokuId,
      title: { romaji: 'Boku wa Robot-goshi no Kimi ni Koi wo Suru' },
      format: 'MUSIC',
      episodes: 1,
      startDate: { year: 2017, month: 10, day: 21 }
    }
    const bokuFutureMovie = {
      ...media,
      id: 101_635,
      idMal: bokuId,
      title: { romaji: 'Boku wa Robot Goshi no Kimi ni Koi wo Suru' },
      format: 'MOVIE',
      status: 'NOT_YET_RELEASED',
      episodes: null,
      startDate: { year: null, month: null, day: null }
    }
    const bokuHtml = `<html><head><link rel="canonical" href="https://myanimelist.net/anime/${bokuId}/Boku_wa_Robot"></head>
      <div><span class="dark_text">Aired:</span> Oct 21, 2017 </div></html>`
    const bokuDetail = writeCachedMalDetailStart(detailDir, bokuId, bokuHtml, '2026-09-05T00:00:00.000Z')
    const bokuResolution = startDateMappingResolution(bokuSource, [bokuFutureMovie, bokuMusic], bokuDetail)
    assert.equal(bokuResolution?.media.id, bokuMusic.id,
      'MAL Special may map to a dated AniList music entry while an undated future movie shares idMal')

    const monthName = (month) => [...MAL_MONTHS.keys()][month - 1].replace(/^./, (letter) => letter.toUpperCase())
    const additionalKnownOneToMany = [
      [36_040, 'Saint Seiya: Knights of the Zodiac', 'ONA', 12, [2019, 7, 19], 102_427, [
        [102_427, 'ONA', 'FINISHED', 6, [2019, 7, 19]], [114_448, 'ONA', 'FINISHED', 6, [2020, 1, 23]]
      ]],
      [38_431, 'Persona 5 the Animation Specials', 'TV Special', 2, [2018, 12, 31], 106_169, [
        [106_169, 'SPECIAL', 'FINISHED', 1, [2018, 12, 31]], [106_896, 'SPECIAL', 'FINISHED', 1, [2019, 3, 23]]
      ]],
      [39_591, 'Persona 5 the Animation OVA', 'Special', 2, [2019, 5, 29], 109_418, [
        [109_418, 'OVA', 'FINISHED', 1, [2019, 5, 29]], [110_265, 'OVA', 'FINISHED', 1, [2019, 6, 26]]
      ]],
      [51_039, 'Doupo Cangqiong: Nian Fan', 'ONA', 219, [2022, 7, 31], 137_728, [
        [137_728, 'ONA', 'FINISHED', 52, [2022, 7, 31]], [196_613, 'ONA', 'RELEASING', 62, [2025, 8, 3]]
      ]],
      [52_684, 'Shen Yin Wangzuo 2', 'ONA', 182, [2022, 11, 10], 153_499, [
        [153_499, 'ONA', 'FINISHED', 130, [2022, 11, 10]], [185_729, 'ONA', 'FINISHED', 52, [2025, 5, 1]]
      ]],
      [61_469, 'JoJo no Kimyou na Bouken: Steel Ball Run', 'ONA', null, [2026, 3, 19], 190_327, [
        [190_327, 'ONA', 'FINISHED', 1, [2026, 3, 19]], [210_482, 'ONA', 'NOT_YET_RELEASED', 11, [2026, 9, 25]]
      ]],
      [61_926, 'Summer Pockets Specials', 'Movie', 4, [2025, 8, 15], 195_230, [
        [195_230, 'MOVIE', 'FINISHED', 1, [2025, 8, 15]], [206_609, 'MOVIE', 'FINISHED', 1, [2025, 8, 22]],
        [206_610, 'MOVIE', 'FINISHED', 1, [2025, 8, 29]], [206_611, 'MOVIE', 'FINISHED', 1, [2025, 9, 5]]
      ]]
    ]
    for (const [malId, title, type, episodes, detailDate, selectedId, candidateFacts] of additionalKnownOneToMany) {
      const [year, month, day] = detailDate
      const detailHtml = `<html><head><link rel="canonical" href="https://myanimelist.net/anime/${malId}/Fixture"></head>
        <div><span class="dark_text">Aired:</span> ${monthName(month)} ${day}, ${year} </div></html>`
      const detail = writeCachedMalDetailStart(detailDir, malId, detailHtml, '2026-09-05T00:00:00.000Z')
      const row = sourceRow(malId, { title, type, episodes, startDate: { year, month } })
      const candidates = candidateFacts.map(([id, format, status, candidateEpisodes, [candidateYear, candidateMonth, candidateDay]]) => ({
        ...media,
        id,
        idMal: malId,
        title: { romaji: `${title} ${id}` },
        format,
        status,
        episodes: candidateEpisodes,
        startDate: { year: candidateYear, month: candidateMonth, day: candidateDay }
      }))
      assert.equal(startDateMappingResolution(row, candidates, detail)?.media.id, selectedId,
        `known MAL ${malId} 1:N identity remains resolvable under source compatibility`)
    }

    const incompatibleFormat = { ...earlyOva, format: 'TV' }
    assert.equal(startDateMappingResolution(ovaSource, [incompatibleFormat, lateOva], ovaDetailEvidence), null,
      'a date match cannot override an incompatible MAL/AniList format')
    const selectedEpisodesExceedAggregate = { ...earlyOva, episodes: 3 }
    const unknownLaterEpisodes = { ...lateOva, episodes: null }
    assert.equal(startDateMappingResolution(ovaSource, [selectedEpisodesExceedAggregate, unknownLaterEpisodes], ovaDetailEvidence), null,
      'a selected component cannot exceed the known MAL aggregate episode count')
    const aggregateTotalMismatch = { ...lateOva, episodes: 2 }
    assert.equal(startDateMappingResolution(ovaSource, [earlyOva, aggregateTotalMismatch], ovaDetailEvidence), null,
      'finished known component counts must sum to the known MAL aggregate')
    const ongoingAggregate = { ...aggregateTotalMismatch, status: 'RELEASING' }
    assert.equal(startDateMappingResolution(ovaSource, [earlyOva, ongoingAggregate], ovaDetailEvidence)?.media.id, earlyOva.id,
      'an ongoing split aggregate is not rejected from a provisional component sum')
    assert.equal(startDateMappingResolution({ ...ovaSource, type: 'Experimental' }, [earlyOva, lateOva], ovaDetailEvidence), null,
      'an unknown MAL type remains quarantined')

    const forgedRankingTitle = structuredClone(startDateEvidence)
    forgedRankingTitle.rankingSource.title = 'Different MAL source'
    assert.equal(validStartDateMappingEvidence(forgedRankingTitle, 24_151, earlyOva.id), true,
      'the evidence remains internally valid before it is bound to a specific entry')
    assert.throws(() => nativeMalMapping(ovaSource, earlyOva, forgedRankingTitle),
      /start-date identity malformed/, 'the mapping constructor binds the MAL title to the source row')
    assert.equal(validMalMapping({ ...dateMapping, evidence: forgedRankingTitle }, dateEntry), false,
      'the published mapping validator binds every MAL source fact to the entry')

    const unknownFinished = { ...lateOva, id: 20_901, status: 'FINISHED', startDate: { year: null, month: null, day: null } }
    assert.equal(startDateMappingResolution(ovaSource, [earlyOva, unknownFinished], ovaDetailEvidence), null,
      'an unknown date on any non-NOT_YET_RELEASED candidate blocks resolution')
    const forgedUnknownEvidence = structuredClone(startDateEvidence)
    forgedUnknownEvidence.candidates[1] = anilistCandidateSummary(unknownFinished)
    forgedUnknownEvidence.candidatesSha256 = crypto.createHash('sha256').update(JSON.stringify(forgedUnknownEvidence.candidates)).digest('hex')
    assert.equal(validStartDateMappingEvidence(forgedUnknownEvidence, 24_151, earlyOva.id), false,
      'the evidence validator independently enforces the unknown-date veto')
    const unknownFuture = { ...unknownFinished, status: 'NOT_YET_RELEASED' }
    assert.equal(startDateMappingResolution(ovaSource, [earlyOva, unknownFuture], ovaDetailEvidence)?.media.id, earlyOva.id,
      'an explicitly not-yet-released undated candidate cannot predate a known episode-one candidate')
    const tiedEarliest = { ...lateOva, id: 20_901, startDate: { ...earlyOva.startDate } }
    assert.equal(startDateMappingResolution(ovaSource, [earlyOva, tiedEarliest], ovaDetailEvidence), null,
      'two candidates tied for the earliest full date remain ambiguous')

    assert.deepEqual(parseMalAnimeDetailStart(ovaDetailHtml), {
      airedText: 'Aug 25, 2014 to Dec 12, 2014',
      startDate: { year: 2014, month: 8, day: 25 }
    })
    assert.equal(parseMalAnimeDetailStart(ovaDetailHtml.replace('Aug 25, 2014', 'Aug 2014')), null,
      'month-only detail text is not exact-day evidence')
    assert.deepEqual(parseMalAnimeDetailAiredFact(ovaDetailHtml.replace('Aug 25, 2014', 'Aug 2014')), {
      kind: 'non_exact',
      airedText: 'Aug 2014 to Dec 12, 2014',
      startDate: null
    }, 'a structured lower-precision Aired value is an explicit non-exact fact')

    const detailHtml = (malId, aired) => `<html><head><link rel="canonical" href="https://myanimelist.net/anime/${malId}/Fixture"></head>
      <div><span class="dark_text">Aired:</span> ${aired} </div></html>`
    const response = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => body })
    const noSleep = async () => { throw new Error('single-attempt tests must not sleep') }
    const unavailableMalId = 880_001
    assert.equal(await fetchMalDetailStart(sourceRow(unavailableMalId), detailDir, {
      fetchImpl: async () => response(200, detailHtml(unavailableMalId, 'Not available')),
      sleepImpl: noSleep,
      attempts: 1
    }), null, 'only an identified, structured non-exact Aired fact becomes a durable ambiguity')
    assert.equal(fs.existsSync(malDetailCachePath(detailDir, unavailableMalId)), false,
      'a non-exact detail fact is not forged into an exact-date cache')

    const protocolMalId = 880_002
    await assert.rejects(() => fetchMalDetailStart(sourceRow(protocolMalId), detailDir, {
      fetchImpl: async () => response(200, '<html><title>Checking your browser</title></html>'),
      sleepImpl: noSleep,
      attempts: 1
    }), (error) => error instanceof TransientUpstreamError,
    'a 200 challenge/malformed body is retryable protocol failure, not ambiguity')
    await assert.rejects(() => fetchMalDetailStart(sourceRow(880_006), detailDir, {
      fetchImpl: async () => response(200, detailHtml(880_007, 'Jan 1, 2000')),
      sleepImpl: noSleep,
      attempts: 1
    }), (error) => error instanceof TransientUpstreamError,
    'a valid-looking detail page for another MAL identity is a retryable protocol failure')
    await assert.rejects(() => fetchMalDetailStart(sourceRow(880_003), detailDir, {
      fetchImpl: async () => { throw new Error('socket reset') },
      sleepImpl: noSleep,
      attempts: 1
    }), (error) => error instanceof TransientUpstreamError,
    'an exhausted transport failure remains retryable by the launcher')
    await assert.rejects(() => fetchMalDetailStart(sourceRow(880_004), detailDir, {
      fetchImpl: async () => response(404, 'Not Found'),
      sleepImpl: noSleep,
      attempts: 1
    }), (error) => !(error instanceof TransientUpstreamError) && /HTTP 404/.test(error.message),
    'a deterministic HTTP failure propagates instead of becoming ambiguity')

    const blockedDetailDir = path.join(dir, 'detail-cache-is-a-file')
    fs.writeFileSync(blockedDetailDir, 'not a directory')
    const persistenceMalId = 880_005
    await assert.rejects(() => fetchMalDetailStart(sourceRow(persistenceMalId), blockedDetailDir, {
      fetchImpl: async () => response(200, detailHtml(persistenceMalId, 'Jan 1, 2000')),
      sleepImpl: noSleep,
      attempts: 1
    }), (error) => !(error instanceof TransientUpstreamError) && /EEXIST|ENOTDIR/.test(String(error?.message)),
    'a local cache-write failure propagates without being reclassified as upstream ambiguity')

    assert.deepEqual(Object.keys(ovaDetailEvidence), [
      'version', 'endpoint', 'malId', 'fetchedAt', 'responseSha256', 'responseBody', 'airedText', 'startDate'
    ])
    assert.equal(ovaDetailEvidence.responseBody, ovaDetailHtml, 'detail evidence retains the exact response bytes as text')
    assert.equal(validMalDetailStartEvidence(ovaDetailEvidence, 24_151), true)
    assert.equal(validMalDetailStartEvidence({ ...ovaDetailEvidence, fetchedAt: '2026-09-05T00:00:00Z' }, 24_151), false,
      'detail evidence requires the canonical millisecond UTC timestamp emitted by toISOString')
    const wrongDetailIdentity = structuredClone(ovaDetailEvidence)
    wrongDetailIdentity.responseBody = wrongDetailIdentity.responseBody.replace('/anime/24151/', '/anime/24152/')
    wrongDetailIdentity.responseSha256 = crypto.createHash('sha256').update(wrongDetailIdentity.responseBody).digest('hex')
    assert.equal(validMalDetailStartEvidence(wrongDetailIdentity, 24_151), false,
      'a recomputed body hash cannot hide a conflicting canonical or og MAL id')
    const wrongParsedAired = structuredClone(ovaDetailEvidence)
    wrongParsedAired.responseBody = wrongParsedAired.responseBody.replace('Aug 25, 2014', 'Aug 26, 2014')
    wrongParsedAired.responseSha256 = crypto.createHash('sha256').update(wrongParsedAired.responseBody).digest('hex')
    assert.equal(validMalDetailStartEvidence(wrongParsedAired, 24_151), false,
      'the response body is independently parsed instead of trusting declared Aired fields')
    assert.deepEqual(readCachedMalDetailStart(detailDir, 24_151), laterDetail,
      'the newest exact cache body remains independently valid')
    const wrongRankingMonth = sourceRow(24_151, { startDate: { year: 2014, month: 9 } })
    assert.equal(startDateMappingResolution(wrongRankingMonth, [earlyOva, lateOva], laterDetail), null,
      'detail evidence cannot contradict the frozen ranking month')
    const detailCacheFile = malDetailCachePath(detailDir, 24_151)
    const tamperedDetailCache = JSON.parse(fs.readFileSync(detailCacheFile, 'utf8'))
    assert.equal(tamperedDetailCache.responseBody, laterDetailHtml)
    assert.equal(Object.prototype.hasOwnProperty.call(tamperedDetailCache, 'html'), false)
    tamperedDetailCache.responseBody = tamperedDetailCache.responseBody.replace('Dec 12', 'Dec 13')
    fs.writeFileSync(detailCacheFile, JSON.stringify(tamperedDetailCache))
    assert.equal(readCachedMalDetailStart(detailDir, 24_151), null, 'detail cache validates its raw response hash')
    const uniqueBatch = usableAniListByMalMedia([{ ...media, id: 185_874, idMal: 60_636 }], [sourceRow(24_151), sourceRow(60_636)])
    assert.deepEqual(uniqueBatch?.media, [{ ...media, id: 185_874, idMal: 60_636 }])
    assert.deepEqual(uniqueBatch?.ambiguous, [])
    assert.equal(usableAniListByMalMedia([{ ...media, idMal: 999 }], [sourceRow(24_151), sourceRow(60_636)]), null)

    const pagedIds = Array.from({ length: ANILIST_PAGE_SIZE }, (_, index) => 10_000 + index)
    const pagedMedia = pagedIds.map((idMal, index) => ({ ...media, id: 30_000 + index, idMal }))
    pagedMedia.push({ ...media, id: 40_000, idMal: pagedIds[0] })
    const pagedFile = batchCachePath(dir, pagedIds, 2, options.kind)
    writeCachedAniListBatch(pagedFile, pagedIds, pagedMedia, options, 2)
    const pagedCache = readCachedAniListBatch(pagedFile, pagedIds, options)
    assert.equal(pagedCache?.pageCount, 2)
    assert.equal(pagedCache?.media.length, 51, 'the v3 cache retains candidates beyond the first 50-row page')
    assert.equal(usableAniListByMalMedia(pagedCache.media, pagedIds.map((malId) => sourceRow(malId)))?.ambiguous.length, 1)

    const rawRows = Array.from({ length: MAL_PAGE_SIZE }, (_, index) => {
      const rawRank = index + 1
      // A repeated ID at a moving page boundary remains in the raw receipt.  The compact
      // benchmark list must retain rank 1 and skip only the later occurrence at raw rank 2.
      const malId = rawRank === 2 ? 1_001 : 1_000 + rawRank
      return {
        malId,
        rawRank,
        members: 10_000 - rawRank,
        title: `Raw fixture ${rawRank}`,
        type: 'TV',
        episodes: 1,
        startDate: { year: 2000, month: 1 }
      }
    })
    assert.equal(validRawTopRows(rawRows, MAL_PAGE_SIZE), true)
    assert.equal(validRawTopRows([{ ...rawRows[0], malId: String(rawRows[0].malId) }, ...rawRows.slice(1)], MAL_PAGE_SIZE), false,
      'ranking checkpoints reject numeric strings')
    assert.equal(validRawTopRows([{ ...rawRows[0], members: 1.5 }, ...rawRows.slice(1)], MAL_PAGE_SIZE), false,
      'ranking checkpoints require parser-produced safe-integer member counts')
    assert.equal(validRawTopRows([{ ...rawRows[0], title: 123 }, ...rawRows.slice(1)], MAL_PAGE_SIZE), false,
      'ranking titles must be native nonempty strings')
    assert.equal(validRawTopRows([{ ...rawRows[0], type: { name: 'TV' } }, ...rawRows.slice(1)], MAL_PAGE_SIZE), false,
      'ranking types must be native nonempty strings')
    assert.equal(validRawTopRows([{ ...rawRows[0], sourceHint: 'forged' }, ...rawRows.slice(1)], MAL_PAGE_SIZE), false,
      'v4 raw rows have an exact producer schema')
    assert.equal(validRawTopRows([{ ...rawRows[0], startDate: { year: 1899, month: 1 } }, ...rawRows.slice(1)], MAL_PAGE_SIZE), false,
      'ranking source years below the supported range are rejected')
    assert.equal(validRawTopRows([{ ...rawRows[0], startDate: { year: 3001, month: 1 } }, ...rawRows.slice(1)], MAL_PAGE_SIZE), false,
      'ranking source years above the supported range are rejected')
    assert.equal(validRawTopRows(rawRows.slice(0, -1), MAL_PAGE_SIZE), false, 'a raw checkpoint must end on a complete page')
    const selection = firstSeenSelection(rawRows, 49)
    assert.deepEqual(selection.rows.slice(0, 2).map((row) => ({ malId: row.malId, rank: row.rank, rawRank: row.rawRank })), [
      { malId: 1_001, rank: 1, rawRank: 1 },
      { malId: 1_003, rank: 2, rawRank: 3 }
    ])
    assert.deepEqual(selection.duplicateOccurrences, [{ malId: 1_001, rawRank: 2, firstRawRank: 1 }])
    assert.equal(selection.rows.length, 49)
    assert.equal(selection.rawSelectionThrough, 50)
    assert.equal(validCompactTopRows(selection.rows), true)
    assert.equal(validCompactTopRows([{ ...selection.rows[0], sourceHint: 'forged' }, ...selection.rows.slice(1)]), false,
      'v4 selected rows have an exact producer schema')
    assert.equal(validCompactTopRows([{ ...selection.rows[0], title: '' }, ...selection.rows.slice(1)]), false,
      'selected-row titles cannot be empty')
    assert.equal(validCompactTopRows([{ ...selection.rows[0], members: Number.MAX_VALUE }, ...selection.rows.slice(1)]), false,
      'selected rows reject finite but non-safe member counts')

    const rankingFile = path.join(dir, 'top-members-49.json')
    const rankingArgs = { source: 'mal', limit: 49 }
    const written = writeTopCache(rankingFile, rankingArgs, rawRows)
    assert.equal(written.complete, true)
    const cachedRanking = readTopCache(rankingFile, rankingArgs)
    assert.deepEqual(cachedRanking?.rawRows, rawRows, 'raw source evidence must retain duplicated MAL IDs')
    assert.deepEqual(cachedRanking?.rows, selection.rows, 'the certified universe is a deterministic first-seen projection')
    assert.equal(cachedRanking?.complete, true)
    const savedRanking = JSON.parse(fs.readFileSync(rankingFile, 'utf8'))
    assert.equal(savedRanking.version, MAL_RANKING_CACHE_VERSION)
    assert.equal(savedRanking.sourcePolicy, 'mal')
    assert.equal(savedRanking.actualSource, 'mal')
    assert.equal(savedRanking.ordering, MAL_RANKING_ORDER)
    assert.deepEqual(savedRanking.rawSourceRows.slice(0, 2).map((row) => row.malId), [1_001, 1_001])
    assert.equal(savedRanking.sourceRows.length, 49)
    const staleRanking = structuredClone(savedRanking)
    staleRanking.version = 3
    fs.writeFileSync(rankingFile, JSON.stringify(staleRanking))
    assert.equal(readTopCache(rankingFile, rankingArgs), null, 'v3 ranking rows lack the disambiguation fields contract')
    fs.writeFileSync(rankingFile, JSON.stringify(savedRanking))
    savedRanking.sourceRows[1].rawRank = 2
    fs.writeFileSync(rankingFile, JSON.stringify(savedRanking))
    assert.equal(readTopCache(rankingFile, rankingArgs), null, 'a cache cannot rewrite the first-seen projection')

    const malRow = (rankTag, rawRank, malId, details = {}) => {
      const type = details.type ?? 'TV'
      const episodes = details.episodes === null ? '?' : (details.episodes ?? 1)
      const date = details.date ?? 'Jan 2000'
      return `<tr class="ranking-list">
      <${rankTag} class="lightLink top-anime-rank-text">${rawRank}</${rankTag}>
      <a href="https://myanimelist.net/anime/${malId}/Fixture-${rawRank}"></a>
      <div class="detail"><div class="di-ib clearfix"><h3 class="fl-l fs14 fw-b anime_ranking_h3"><a href="#">Fixture ${rawRank}</a></h3></div><br>
      <div class="information di-ib mt4">${type} (${episodes} eps)<br>${date}<br>${(10_000 - rawRank).toLocaleString('en-US')} members</div></div>
    </tr>`
    }
    const malPage = (rankTag) => Array.from({ length: MAL_PAGE_SIZE }, (_, index) => {
      const rawRank = index + 1
      const details = rawRank === 1
        ? { type: 'TV Special', episodes: null, date: 'Oct 2026 - ?' }
        : rawRank === 3 ? { type: 'Movie', episodes: 1, date: 'Not available' } : {}
      return malRow(rankTag, rawRank, rawRank === 2 ? 2_001 : 2_000 + rawRank, details)
    }).join('\n')
    for (const rankTag of ['i', 'span']) {
      const parsed = parseMalTopPage(malPage(rankTag), { offset: 0, pageSize: MAL_PAGE_SIZE }).rows
      assert.equal(parsed.length, MAL_PAGE_SIZE, `MAL ${rankTag} markup parses a full raw page`)
      assert.deepEqual(parsed.slice(0, 2).map((row) => ({ malId: row.malId, rawRank: row.rawRank })), [
        { malId: 2_001, rawRank: 1 },
        { malId: 2_001, rawRank: 2 }
      ], `MAL ${rankTag} parser permits repeated IDs at continuous raw ranks`)
      assert.equal(parsed[0].type, 'TV Special', 'MAL parser preserves multi-word media labels')
      assert.equal(parsed[0].episodes, null, 'MAL ? episode count remains unknown instead of becoming zero')
      assert.deepEqual(parsed[0].startDate, { year: 2026, month: 10 })
      assert.equal(parsed[2].type, 'Movie')
      assert.equal(parsed[2].episodes, 1)
      assert.equal(parsed[2].startDate, null, 'MAL unavailable start dates remain explicitly unknown')
      assert.equal(validRawTopRows(parsed, MAL_PAGE_SIZE), true)
    }
    const anomalyEvidence = {
      url: 'https://myanimelist.net/topanime.php?type=bypopularity&limit=50',
      status: 200,
      fetchedAt: '2026-09-04T00:00:00.000Z',
      responseSha256: crypto.createHash('sha256').update(malPage('span')).digest('hex'),
      rows: null,
      html: malPage('span')
    }
    const anomalyFile = writeMalSourceAnomaly(path.join(dir, 'mal-source-anomalies-v1'), {
      requestedLimit: 100,
      sourcePolicy: 'mal',
      kind: 'page_unparseable',
      offset: 50,
      checkpointRows: 50,
      cachedTail: rawRows.at(-1),
      page: anomalyEvidence
    })
    const anomaly = JSON.parse(fs.readFileSync(anomalyFile, 'utf8'))
    assert.equal(anomaly.version, 'mal-ranking-source-anomaly-v1')
    assert.equal(anomaly.kind, 'page_unparseable')
    assert.equal(anomaly.page.html, undefined)
    assert.ok(anomaly.htmlFiles.page)
    assert.ok(fs.existsSync(path.join(path.dirname(anomalyFile), anomaly.htmlFiles.page)))

    const evidence = aniZipMappingEvidence(
      { mappings: { mappings: { mal_id: 202, anilist_id: 101 } } },
      { malId: 202 },
      media
    )
    assert.equal(evidence.malId, 202)
    assert.equal(evidence.anilistId, 101)
    assert.throws(() => aniZipMappingEvidence(
      { mappings: { mappings: { mal_id: 202, anilist_id: 999 } } },
      { malId: 202 },
      media
    ))
    assert.throws(() => aniZipMappingEvidence(
      { mappings: { mappings: { mal_id: 999, anilist_id: 101 } } },
      { malId: 202 },
      media
    ))
    const nativeMapping = nativeMalMapping(sourceRow(202), media)
    assert.equal(nativeMapping.route, 'anilist_idMal_unique')
    assert.equal(validMalMapping(nativeMapping, entryFromAni(media, sourceRow(202))), true)
    const fallbackMapping = fallbackMalMapping(
      { mappings: { mappings: { mal_id: 202, anilist_id: 101 } } },
      sourceRow(202),
      media
    )
    assert.equal(fallbackMapping.route, 'ani_zip_unique')
    assert.equal(validMalMapping(fallbackMapping, entryFromAni(media, sourceRow(202))), true)
    const unmappedEvidence = anizipResolutionRecord(303, { mappings: { mal_id: 303 } })
    assert.equal(validAnizipResolutionRecord(unmappedEvidence, 303), true)
    const http404Evidence = anizipResolutionRecord(64_847, anizipHttpNotFoundReceipt('"Not Found"'))
    assert.equal(http404Evidence.reason, 'ani_zip_http_404')
    assert.equal(validAnizipResolutionRecord(http404Evidence, 64_847), true)
    const forgedHttpReceipt = {
      ...http404Evidence,
      response: { httpStatus: 500, body: 'server error' },
      responseSha256: crypto.createHash('sha256').update(JSON.stringify({ httpStatus: 500, body: 'server error' })).digest('hex')
    }
    assert.equal(validAnizipResolutionRecord(forgedHttpReceipt, 64_847), false)
    assert.throws(() => anizipResolutionRecord(64_847, { httpStatus: 500, body: 'server error' }))
    const transientAnizipFailure = new TransientUpstreamError('HTTP 503 exhausted')
    const preservedTransient = anizipFallbackTransportError(64_847, transientAnizipFailure)
    assert.equal(preservedTransient, transientAnizipFailure)
    assert.equal(preservedTransient instanceof TransientUpstreamError ? TRANSIENT_UPSTREAM_EXIT_CODE : 1, 75)
    const permanentAnizipFailure = anizipFallbackTransportError(64_847, new Error('HTTP 400'))
    assert.equal(permanentAnizipFailure instanceof TransientUpstreamError, false)
    assert.match(permanentAnizipFailure.message, /ani\.zip resolver transport failed for MAL 64847/)
    const anizipDir = path.join(dir, 'ani.zip')
    writeCachedAnizipResolution(anizipDir, unmappedEvidence)
    assert.deepEqual(readCachedAnizipResolution(anizipDir, 303), unmappedEvidence)
    const sourceRows = [
      sourceRow(202),
      sourceRow(303, { rank: 2, rawRank: 4, members: 900, title: 'Explicitly unmapped', type: 'OVA' })
    ]
    const mappedEntry = entryFromAni(media, sourceRows[0])
    assert.equal(mappedEntry.malRawRank, 1)
    assert.deepEqual(topMALUniverseIssues(sourceRows, [mappedEntry], [sourceRows[1]], new Map([[303, unmappedEvidence]])), [])
    assert.ok(topMALUniverseIssues(sourceRows, [{ ...mappedEntry, malRawRank: 2 }], [sourceRows[1]], new Map([[303, unmappedEvidence]])).includes('entry_source_partition_invalid:101'))
    assert.ok(topMALUniverseIssues(sourceRows, [mappedEntry], [{ ...sourceRows[1], rawRank: 3 }], new Map([[303, unmappedEvidence]])).includes('unmapped_source_partition_invalid:303'))
    assert.ok(topMALUniverseIssues(sourceRows, [mappedEntry], [], new Map()).includes('source_universe_not_exhaustively_partitioned'))
    const ambiguity = anilistAmbiguityRecord(202, [media, { ...media, id: 102 }])
    assert.equal(validAnilistAmbiguityRecord(ambiguity, 202), true)
    assert.deepEqual(topMALUniverseIssues(
      [sourceRows[0]],
      [],
      [],
      new Map(),
      [{ ...sourceRows[0], anilistResolution: ambiguity }]
    ), [])
    const forgedAmbiguity = structuredClone(ambiguity)
    forgedAmbiguity.candidateIds[1] = 999
    assert.equal(validAnilistAmbiguityRecord(forgedAmbiguity, 202), false)
    assert.throws(() => parseArgs(['--limit', '1.5']))
    assert.throws(() => parseArgs(['--source', 'mal']))
    assert.throws(() => parseArgs(['--refresh']))
    assert.throws(() => parseArgs(['--progress']))
    assert.throws(() => parseArgs(['--unknown']))
    console.log('MAL top exporter self-test: direct source, first-seen dedup, cache, batch, and transient fallback guards passed')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

async function main () {
  const args = parseArgs(process.argv.slice(2))
  if (args.selftest) {
    await exporterSelftest()
    return
  }
  fs.mkdirSync(args.progress, { recursive: true })
  const exportLock = acquireStrictBenchmarkLock(args.progress, {
    command: process.argv.join(' '),
    mode: 'mal-top-export'
  })
  let exportLockReleased = false
  const releaseExportLock = () => {
    if (exportLockReleased) return
    exportLockReleased = true
    exportLock.release()
  }
  process.once('exit', releaseExportLock)
  try {
    assertExporterLaunchLease(args.progress)
  const cachePath = path.join(args.progress, `top-members-${args.limit}.json`)
  const anomalyDir = path.join(args.progress, 'mal-source-anomalies-v1')
  const aniListCacheDir = path.join(args.progress, 'anilist-idmal-batches-v3')
  const fallbackMetadataCacheDir = path.join(args.progress, 'anilist-id-batches-v3')
  const anizipFallbackCacheDir = path.join(args.progress, 'anizip-fallback-v1')
  const malDetailCacheDir = path.join(args.progress, 'mal-anime-detail-start-v1')
  /** @type {Array<{ malId: number, rank: number, rawRank: number, members: number, title: string, type: string, episodes: number | null, startDate: {year: number, month: number} | null }>} */
  let top = []
  /** @type {Array<{ malId: number, rawRank: number, members: number, title: string, type: string, episodes: number | null, startDate: {year: number, month: number} | null }>} */
  let rawSourceRows = []
  let selection = firstSeenSelection(rawSourceRows, args.limit)
  const recordMalAnomaly = (event) => {
    try {
      return writeMalSourceAnomaly(anomalyDir, {
        requestedLimit: args.limit,
        sourcePolicy: 'mal',
        ...event
      })
    } catch (error) {
      // Evidence persistence must not turn a bad upstream page into an accepted one.
      console.error(`  Could not persist MAL source-anomaly evidence: ${error?.message || error}`)
      return null
    }
  }
  if (fs.existsSync(cachePath)) {
    const checkpoint = readTopCache(cachePath, args)
    if (checkpoint) {
      rawSourceRows = checkpoint.rawRows
      selection = checkpoint.selection
      top = selection.rows
      console.log(
        checkpoint.complete
          ? `Using completed direct-MAL first-seen checkpoint: ${top.length}/${args.limit} unique IDs from ${rawSourceRows.length} raw rows (${cachePath})`
          : `Resuming direct-MAL checkpoint: ${top.length}/${args.limit} unique IDs from ${rawSourceRows.length} raw rows (${cachePath})`
      )
    } else {
      console.warn(`Ignoring stale or malformed ranking checkpoint: ${cachePath}`)
    }
  }
  console.log(top.length ? `Continuing toward ${args.limit} unique direct-MAL IDs…` : `Crawling direct MAL for ${args.limit} unique IDs…`)
  const writeCache = (rawRows) => writeTopCache(cachePath, args, rawRows)
  const crawl = selection.rows.length >= args.limit
    ? { rawRows: rawSourceRows, selection, exhausted: true, incompleteReason: null }
    : await fetchTopFromMal(args.limit, writeCache, rawSourceRows, recordMalAnomaly)
  rawSourceRows = crawl.rawRows
  selection = crawl.selection
  top = selection.rows
  writeCache(rawSourceRows)
  console.log(`Cached ${rawSourceRows.length} raw MAL positions → ${top.length}/${args.limit} unique IDs (${cachePath})`)
  if (crawl.incompleteReason === 'dedup_budget_exhausted') {
    const receipt = recordMalAnomaly({
      kind: 'dedup_budget_exhausted',
      rawFetchedThrough: rawSourceRows.length,
      rawFetchCeiling: rawFetchCeiling(args.limit),
      selectedRows: top.length,
      duplicateRowsSkipped: selection.duplicateOccurrences.length,
      rawSelectionThrough: selection.rawSelectionThrough,
      page: null
    })
    console.error(`De-duplication budget exhausted: ${top.length}/${args.limit} unique IDs after ${rawSourceRows.length}/${rawFetchCeiling(args.limit)} raw positions.${receipt ? ` Evidence: ${receipt}` : ''}`)
    process.exit(DEDUP_BUDGET_EXIT_CODE)
  }
  if (top.length < args.limit) {
    // Non-zero so a launcher's retry loop keeps waiting instead of probing a stub corpus.
    console.error('')
    console.error(`Crawl incomplete: ${top.length}/${args.limit} direct-MAL unique IDs.`)
    console.error('Progress is cached at a complete raw-page boundary; re-run to resume.')
    process.exit(2)
  }
  if (top.length !== args.limit || !validCompactTopRows(top) ||
      selection.rawSelectionThrough !== args.limit + selection.duplicateOccurrences.length) {
    throw new Error(`Certified direct-MAL universe must contain exactly ${args.limit} deterministic first-seen rows; got ${top.length}.`)
  }
  console.log(`Selected ${top.length} unique MAL IDs from ${selection.rawSelectionThrough} raw positions; ${selection.duplicateOccurrences.length} duplicate occurrence(s) skipped.`)

  const token = readToken()
  console.log(`Mapping ${top.length} MAL ids through AniList idMal_in…`)
  const aniListResolution = await fetchAniListByMalIds(token, top, aniListCacheDir, malDetailCacheDir)
  const aniByMal = aniListResolution.mapped
  const ambiguousByMal = aniListResolution.ambiguous
  const startDateEvidenceByMal = aniListResolution.startDateEvidence

  const missing = top.filter((r) => !aniByMal.has(r.malId) && !ambiguousByMal.has(r.malId)).map((r) => r.malId)
  console.log(`AniList mapped ${aniByMal.size}/${top.length}; ${ambiguousByMal.size} ambiguous; ${missing.length} left for ani.zip`)
  const fallbackResult = missing.length
    ? await anizipFallback(missing, anizipFallbackCacheDir)
    : { mapped: new Map(), unmapped: new Map() }
  const fallback = fallbackResult.mapped
  const fallbackUnmapped = fallbackResult.unmapped
  if (fallback.size + fallbackUnmapped.size !== missing.length) {
    throw new Error('ani.zip resolver did not leave one pinned mapped/unmapped result for every direct AniList miss.')
  }
  const fallbackAniListIds = [...new Set([...fallback.values()].map((hit) => Number(hit.anilistId)).filter(Number.isFinite))]
  const fallbackAniById = fallbackAniListIds.length
    ? await fetchAniListByIds(token, fallbackAniListIds, fallbackMetadataCacheDir)
    : new Map()
  const fallbackMetadataMissing = fallbackAniListIds.filter((id) => !fallbackAniById.has(id))
  if (fallbackMetadataMissing.length) {
    throw new Error(
      `ani.zip mapped ${fallbackAniListIds.length} AniList ids but ${fallbackMetadataMissing.length} could not be frozen from AniList ` +
      `(${fallbackMetadataMissing.slice(0, 12).join(', ')}${fallbackMetadataMissing.length > 12 ? ', …' : ''}); retry export rather than emit incomplete strict targets.`
    )
  }

  /** @type {Map<number, any>} */
  const byId = new Map()
  const addUniqueEntry = (entry, row, source) => {
    const id = Number(entry?.id)
    const prior = byId.get(id)
    if (prior) {
      throw new Error(
        `MAL-to-AniList identity collision: MAL ${row.malId} (rank ${row.rank}) and MAL ${prior.idMal} ` +
        `(rank ${prior.malRank}) both resolve to AniList ${id} through ${source}; refuse to silently drop a ranked title.`
      )
    }
    byId.set(id, entry)
  }
  for (const row of top) {
    const m = aniByMal.get(row.malId)
    if (m) {
      if (Number(m.idMal) !== Number(row.malId)) {
        throw new Error(`AniList idMal_in identity mismatch for MAL ${row.malId}: returned ${String(m.idMal)}`)
      }
      const startDateEvidence = startDateEvidenceByMal.get(Number(row.malId)) || null
      addUniqueEntry(entryFromAni(m, row, { malMapping: nativeMalMapping(row, m, startDateEvidence) }), row, 'anilist_idMal_in')
      continue
    }
    const hit = fallback.get(row.malId)
    const media = hit ? fallbackAniById.get(Number(hit.anilistId)) : null
    if (!hit) continue
    if (!media || Number(media.id) !== Number(hit.anilistId)) {
      throw new Error(`AniList fallback metadata identity mismatch for MAL ${row.malId}`)
    }
    const reportedMalId = media.idMal == null ? null : Number(media.idMal)
    if (reportedMalId != null && reportedMalId !== Number(row.malId)) {
      throw new Error(`AniList fallback MAL identity mismatch for AniList ${media.id}: expected MAL ${row.malId}, got ${String(media.idMal)}`)
    }
    const malMapping = fallbackMalMapping(hit, row, media)
    addUniqueEntry(entryFromAni(media, row, { malMapping }), row, 'ani_zip_then_anilist_id')
  }

  // Popularity order, so the report reads top-down and a regression near the head is
  // impossible to miss behind nine thousand rows of tail.
  const entries = [...byId.values()].sort((a, b) => (a.malRank || 1e9) - (b.malRank || 1e9))

  // Do this before publishing library-all.json. A benchmark that quietly starts with one
  // unknown release status or an untyped relation is worse than a delayed benchmark because
  // it can turn a mutable/unproven fact into a seemingly precise percentage.
  const incomplete = entries.filter((entry) => {
    if (!Number.isSafeInteger(Number(entry?.id)) || !Number.isSafeInteger(Number(entry?.idMal)) || Number(entry.idMal) <= 0 ||
        !Number.isSafeInteger(Number(entry?.malRank)) || !Number.isSafeInteger(Number(entry?.malRawRank))) return true
    if (!ANILIST_RELEASE_STATUSES.has(String(entry?.mediaStatus || '').toUpperCase())) return true
    if (!Array.isArray(entry?.relations?.edges)) return true
    if (!validMalMapping(entry?.malMapping, entry)) return true
    return entry.relations.edges.some((edge) => {
      const node = edge?.node
      return Number.isFinite(Number(node?.id)) && !String(node?.type || '').trim()
    })
  })
  if (incomplete.length) {
    throw new Error(
      `Refusing to publish a strict library with ${incomplete.length} incomplete AniList records ` +
      `(${incomplete.slice(0, 12).map((entry) => entry.id).join(', ')}${incomplete.length > 12 ? ', …' : ''}); retry export.`
    )
  }

  const unmapped = top.filter((r) => !aniByMal.has(r.malId) && fallbackUnmapped.has(r.malId))
  const ambiguousMalRows = top
    .filter((row) => ambiguousByMal.has(Number(row.malId)))
    .map((row) => ({
      ...row,
      anilistResolution: anilistAmbiguityRecord(row.malId, ambiguousByMal.get(Number(row.malId)))
    }))
  const universeIssues = topMALUniverseIssues(top, entries, unmapped, fallbackUnmapped, ambiguousMalRows)
  if (universeIssues.length) {
    throw new Error(`Refusing to publish a non-exhaustive MAL top-${args.limit} universe: ${universeIssues.slice(0, 8).join(', ')}`)
  }
  const unmappedMalRows = unmapped.map((row) => ({
    ...row,
    anizipResolution: fallbackUnmapped.get(Number(row.malId))
  }))
  const payload = {
    schemaVersion: LIBRARY_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    viewer: { source: 'mal-top-members+anilist+anizip', orderedBy: 'MAL page order; first MAL ID occurrence wins' },
    seedId: null,
    statuses: ['PLANNING'],
    format: 'ALL',
    count: entries.length,
    malRanking: {
      version: 'mal-top-members-v4-first-seen-unique',
      source: 'mal',
      requestedLimit: args.limit,
      ordering: MAL_RANKING_ORDER,
      deduplication: {
        version: 'mal-id-first-seen-v1',
        rawFetchedThrough: rawSourceRows.length,
        rawFetchCeiling: rawFetchCeiling(args.limit),
        rawSelectionThrough: selection.rawSelectionThrough,
        duplicateRowsSkipped: selection.duplicateOccurrences.length,
        rawRowsSha256: sourceRowsSha256(rawSourceRows),
        selectedRowsSha256: sourceRowsSha256(top)
      },
      rawSourceRows,
      sourceRows: top
    },
    unmappedMalRows,
    ambiguousMalRows,
    entries
  }
  fs.mkdirSync(path.dirname(args.out), { recursive: true })
  const stagedOutput = `${args.out}.${process.pid}.tmp`
  try {
    fs.writeFileSync(stagedOutput, JSON.stringify(payload, null, 2))
    fs.renameSync(stagedOutput, args.out)
  } finally {
    fs.rmSync(stagedOutput, { force: true })
  }

  console.log('')
  console.log(`Wrote ${entries.length} AniList entries → ${args.out}`)
  console.log(`  MAL source rows: ${top.length}; mapped: ${entries.length}; no equivalent: ${unmapped.length}; ambiguous: ${ambiguousMalRows.length}`)
  if (ambiguousMalRows.length) console.log('  Ambiguous mappings are quarantined; they are not sent to ani.zip or scored.')
  } finally {
    process.removeListener('exit', releaseExportLock)
    releaseExportLock()
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(e instanceof TransientUpstreamError ? TRANSIENT_UPSTREAM_EXIT_CODE : 1)
})
