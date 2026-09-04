/**
 * Export the top N MyAnimeList anime by member count into the library-search-audit shape.
 *
 * This is the headline coverage corpus. The per-user lists (`goge`, `cyndninja`) measure
 * whether the matcher can serve one person's taste; this measures whether it can serve the
 * thing everybody actually watches, ordered by how many people watch it. A miss at rank 40
 * is a different kind of failure from a miss at rank 9,800, and only this corpus can tell
 * them apart — so entries keep their MAL rank and member count and stay in that order.
 *
 * Every media type MAL lists is included: TV, MOVIE, OVA, ONA, SPECIAL, MUSIC, CM, PV, TV
 * SPECIAL. No format filter, because the popularity list has no format filter — anything
 * dropped here would be a coverage number quietly measured against a smaller denominator.
 *
 * Flow: MAL `topanime.php?type=bypopularity` → AniList `idMal_in` batches → ani.zip for the
 * leftovers → library-*.json. Jikan is a fallback, not the source: it proxies MAL, so using
 * it adds a second service that has to be up, and on 2026-08-15 it was the one that wasn't.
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
 *   … --refresh                     re-crawl instead of reusing the cached pages
 *   … --source mal|jikan|auto       ranking source (default auto: direct MAL, Jikan only for a clean fallback)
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

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const DEFAULT_PROGRESS = path.join(ROOT, 'downloads', 'library-search-audit')
const JIKAN = 'https://api.jikan.moe/v4'
const ANIZIP = 'https://api.ani.zip'
const UA = 'Shiru-MAL-Top-Export/1.0'
// Keep this in lockstep with library-search-audit.mjs.  The certified probe refuses an
// export without typed AniList relations because source material titles cannot safely
// participate in a torrent sibling oracle.
const LIBRARY_SCHEMA_VERSION = 'audit-library-v4-certified-mal-universe'
// A response checkpoint is only safe when it proves the exact GraphQL projection that the
// certified runner consumes.  The v1 cache predates typed relation nodes and end dates, so
// it must never be silently reused for a strict corpus.
const ANILIST_BATCH_CACHE_VERSION = 2
const ANILIST_MEDIA_PROJECTION = 'media-fields-v2-typed-relations-status-end-date'
const ANILIST_RELEASE_STATUSES = new Set(['FINISHED', 'RELEASING', 'NOT_YET_RELEASED', 'CANCELLED', 'HIATUS'])
const MAL_RANKING_CACHE_VERSION = 2
const MAL_RANKING_ORDER = 'members_desc'
const MAL_RANKING_STABILITY_VERSION = 'mal-ranking-stability-v1'
// A source contradiction is materially different from a transport outage.  The launcher
// resumes a checkpoint after an outage, but must start a new rank-1 attempt after a
// contradiction so it cannot retry the same incompatible page boundary forever.
const SOURCE_ANOMALY_EXIT_CODE = 3
const ANIZIP_FALLBACK_CACHE_VERSION = 1
const MAL_PAGE_SIZE = 50
/** Jikan caps `limit` at 25 per page, so N ids is ceil(N/25) requests. */
const JIKAN_PAGE_SIZE = 25
/** Jikan v4 allows 3 req/s and 60 req/min. Each page boundary is re-read for integrity. */
const JIKAN_SLEEP_MS = 2100

/**
 * Jikan keeps `rank` as MAL's score-weighted rank even when `filter=bypopularity`
 * orders the endpoint by members. The request's actual rank is `popularity`.
 */
function jikanPopularityRank (entry) {
  const rank = Number(entry?.popularity)
  return Number.isSafeInteger(rank) && rank > 0 ? rank : NaN
}

function jikanRowAtPopularityRank (payload, rank) {
  const rows = (Array.isArray(payload?.data) ? payload.data : [])
    .filter((entry) => jikanPopularityRank(entry) === rank)
  return rows.length === 1 ? rows[0] : null
}

function jikanTopPageUrl (page) {
  // Jikan's documented default is 25 items. Its redundant `limit=25` cache key has returned
  // 504 for page 2 while the canonical default-page-size route returns the same rank window.
  // We still reject a response whose declared page size is not exactly 25 below.
  return `${JIKAN}/top/anime?filter=bypopularity&page=${page}`
}

function parseArgs (argv) {
  const out = { limit: 10_000, progress: '', out: '', refresh: false, source: 'auto', selftest: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--limit') {
      const limit = Number(argv[++i])
      if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('--limit must be a positive integer')
      out.limit = limit
    }
    else if (a === '--progress') out.progress = path.resolve(argv[++i] || '')
    else if (a === '--out') out.out = path.resolve(argv[++i] || '')
    else if (a === '--refresh') out.refresh = true
    else if (a === '--source') out.source = String(argv[++i] || 'auto').toLowerCase()
    else if (a === '--selftest') out.selftest = true
  }
  if (!['auto', 'mal', 'jikan'].includes(out.source)) {
    throw new Error('--source must be one of: auto, mal, jikan')
  }
  if (!out.progress) out.progress = path.join(ROOT, 'downloads', 'mal-top-coverage')
  if (!out.out) out.out = path.join(out.progress, 'library-all.json')
  return out
}

function sleep (ms) {
  return new Promise((r) => setTimeout(r, ms))
}

function readToken () {
  const env = process.env.AL_TOKEN || process.env.ANILIST_TOKEN
  if (env) return env.trim()
  const p = path.join(DEFAULT_PROGRESS, '.al-token')
  if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8').trim()
  throw new Error('Missing AniList token (AL_TOKEN or downloads/library-search-audit/.al-token)')
}

async function fetchJson (url, { retries = 8, headers = {} } = {}) {
  for (let attempt = 0; ; attempt++) {
    let res
    try {
      res = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': UA, ...headers }
      })
    } catch (error) {
      if (attempt >= retries) throw new Error(`Network error fetching ${url}: ${error?.message || error}`)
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
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      throw new Error(`HTTP ${res.status} ${url}: ${body.slice(0, 200)}`)
    }
    try {
      return await res.json()
    } catch (error) {
      if (attempt >= retries) throw new Error(`Invalid JSON from ${url}: ${error?.message || error}`)
      const wait = Math.min(90_000, 1500 * (2 ** attempt))
      console.warn(`  invalid JSON ${url} — sleep ${Math.round(wait / 1000)}s (attempt ${attempt + 1}/${retries})`)
      await sleep(wait)
    }
  }
}

async function alGraphql (token, query, variables = {}, { retries = 8 } = {}) {
  for (let attempt = 0; ; attempt++) {
    let res
    try {
      res = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: token },
        body: JSON.stringify({ query, variables })
      })
    } catch (e) {
      if (attempt >= retries) throw e
      const wait = Math.min(90_000, 2500 * (2 ** attempt))
      console.warn(`  AniList network error — sleep ${Math.round(wait / 1000)}s (attempt ${attempt + 1}/${retries})`)
      await sleep(wait)
      continue
    }
    let json = null
    try { json = await res.json() } catch { json = null }
    const errMsg = json?.errors?.map((e) => e.message).join('; ') || ''
    if ((res.status === 429 || res.status >= 500 || /too many requests/i.test(errMsg)) && attempt < retries) {
      const wait = Math.min(90_000, 2500 * (2 ** attempt))
      const why = res.status === 429 || /too many requests/i.test(errMsg) ? 'rate-limited' : `HTTP ${res.status}`
      console.warn(`  AniList ${why} — sleep ${Math.round(wait / 1000)}s (attempt ${attempt + 1}/${retries})`)
      await sleep(wait)
      continue
    }
    if (!res.ok || json?.errors?.length) throw new Error(`AniList GraphQL failed: ${errMsg || res.status}`)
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
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .trim()
}

/** A resumed rank list is source evidence, not a convenience cache. Reject vague old shapes. */
function validTopRows (rows, limit, pageSize = 0) {
  if (!Array.isArray(rows) || rows.length > limit) return false
  // A resumable checkpoint can only end at an upstream page boundary (or at the requested
  // final rank). Anything else could have skipped an item inside a page before a retry.
  if (rows.length < limit && pageSize > 0 && rows.length % pageSize !== 0) return false
  const ids = new Set()
  let priorMembers = Infinity
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    const malId = Number(row?.malId)
    if (!Number.isSafeInteger(malId) || malId <= 0 || ids.has(malId) || Number(row?.rank) !== i + 1) return false
    const members = Number(row?.members)
    if (!Number.isFinite(members) || members <= 0 || members > priorMembers ||
        typeof row?.title !== 'string' || typeof row?.type !== 'string') return false
    ids.add(malId)
    priorMembers = members
  }
  return true
}

function readTopCache (file, args) {
  try {
    const cached = JSON.parse(fs.readFileSync(file, 'utf8'))
    const actualSource = cached?.actualSource
    const pageSize = actualSource === 'mal' ? 50 : actualSource === 'jikan' ? JIKAN_PAGE_SIZE : 0
    if (
      cached?.version !== MAL_RANKING_CACHE_VERSION ||
      cached?.ordering !== MAL_RANKING_ORDER ||
      cached?.sourcePolicy !== args.source ||
      !['mal', 'jikan'].includes(actualSource) ||
      Number(cached?.limit) !== args.limit ||
      !validTopRows(cached?.rows, args.limit, pageSize)
    ) return null
    return { rows: cached.rows, complete: !!cached.complete, actualSource }
  } catch {
    return null
  }
}

function writeTopCache (file, args, rows, complete, actualSource) {
  const pageSize = actualSource === 'mal' ? 50 : actualSource === 'jikan' ? JIKAN_PAGE_SIZE : 0
  if (!['mal', 'jikan'].includes(actualSource) || !validTopRows(rows, args.limit, pageSize)) {
    throw new Error('Refusing to checkpoint malformed MAL ranking rows.')
  }
  const payload = {
    version: MAL_RANKING_CACHE_VERSION,
    sourcePolicy: args.source,
    actualSource,
    ordering: MAL_RANKING_ORDER,
    fetchedAt: new Date().toISOString(),
    limit: args.limit,
    complete: !!complete,
    rows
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

function sameRankingRow (left, right) {
  return Number(left?.malId) === Number(right?.malId) &&
    Number(left?.rank) === Number(right?.rank) &&
    Number(left?.members) === Number(right?.members) &&
    String(left?.title || '') === String(right?.title || '') &&
    String(left?.type || '') === String(right?.type || '')
}

/** Preserve direct-MAL contradictions as source evidence; never turn them into a new rank list. */
function writeMalSourceAnomaly (dir, event) {
  fs.mkdirSync(dir, { recursive: true })
  const detectedAt = new Date().toISOString()
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify({
    kind: event.kind,
    offset: event.offset,
    checkpointRows: event.checkpointRows,
    cachedTail: event.cachedTail,
    anchorSha256: event.anchor?.responseSha256 || null,
    pageSha256: event.page?.responseSha256 || null
  })).digest('hex').slice(0, 16)
  const stem = `${detectedAt.replace(/[:.]/g, '')}-${fingerprint}`
  const htmlFiles = {}
  for (const [label, evidence] of [['anchor', event.anchor], ['page', event.page]]) {
    if (!evidence?.html) continue
    const file = `${stem}-${label}.html`
    fs.writeFileSync(path.join(dir, file), evidence.html)
    htmlFiles[label] = file
  }
  const receipt = {
    version: 'mal-ranking-source-anomaly-v1',
    detectedAt,
    ...event,
    anchor: malEvidenceForReceipt(event.anchor),
    page: malEvidenceForReceipt(event.page),
    htmlFiles
  }
  const file = path.join(dir, `${stem}.json`)
  fs.writeFileSync(file, JSON.stringify(receipt, null, 2))
  return file
}

function jikanResponseEvidence (url, response) {
  return {
    url,
    fetchedAt: new Date().toISOString(),
    responseSha256: crypto.createHash('sha256').update(JSON.stringify(response)).digest('hex'),
    response
  }
}

function sourceUnavailableEvidence (url, error) {
  return {
    url,
    fetchedAt: new Date().toISOString(),
    error: String(error?.message || error || 'unknown source error')
  }
}

function writeJikanSourceAnomaly (dir, event) {
  fs.mkdirSync(dir, { recursive: true })
  const detectedAt = new Date().toISOString()
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify({
    kind: event.kind,
    page: event.pageNumber,
    checkpointRows: event.checkpointRows,
    cachedTail: event.cachedTail,
    anchorSha256: event.anchor?.responseSha256 || null,
    pageSha256: event.page?.responseSha256 || null
  })).digest('hex').slice(0, 16)
  const file = path.join(dir, `${detectedAt.replace(/[:.]/g, '')}-${fingerprint}.json`)
  fs.writeFileSync(file, JSON.stringify({
    version: 'jikan-ranking-source-anomaly-v1',
    detectedAt,
    ...event
  }, null, 2))
  return file
}

/**
 * A source checkpoint is resumable only while the source remains consistent with it.  Once a
 * boundary or replay contradicts it, keep the whole candidate as evidence and remove it from
 * the live retry path.  The next launch then starts a new source observation at rank 1 instead
 * of splicing a newly ordered suffix onto an old prefix forever.
 */
function archiveSourceCandidateForRestart (cachePath, { args, source, rows, reason, evidenceDir }) {
  if (!fs.existsSync(cachePath)) return null
  const archivedAt = new Date().toISOString()
  const stamp = archivedAt.replace(/[:.]/g, '')
  const nonce = crypto.randomBytes(5).toString('hex')
  const archiveDir = path.join(path.dirname(cachePath), `source-attempt-archive-v1-${stamp}-${nonce}`)
  const archivedCache = path.join(archiveDir, path.basename(cachePath))
  const manifest = {
    version: 'source-attempt-archive-v1',
    archivedAt,
    reason,
    sourcePolicy: args.source,
    actualSource: source,
    requestedLimit: args.limit,
    candidateRows: rows.length,
    candidateRowsSha256: sourceRowsSha256(rows),
    sourceCheckpoint: path.basename(cachePath),
    sourceEvidenceDirectory: evidenceDir ? path.basename(evidenceDir) : null
  }
  fs.mkdirSync(archiveDir, { recursive: false })
  try {
    fs.writeFileSync(path.join(archiveDir, 'archive-manifest.json'), JSON.stringify(manifest, null, 2))
    fs.renameSync(cachePath, archivedCache)
  } catch (error) {
    // If the candidate moved, it is safer to leave that immutable evidence in place than try
    // to restore it over a potentially new checkpoint.  If it did not move, remove only our
    // unique empty/manifest directory and let the caller fail closed with the live cache intact.
    if (!fs.existsSync(archivedCache)) fs.rmSync(archiveDir, { recursive: true, force: true })
    throw error
  }
  return archiveDir
}

/**
 * In auto mode a direct-MAL contradiction is not a reason to stitch in Jikan's next page.  It
 * is a reason to begin a completely independent Jikan attempt.  The archived manifest makes
 * that source hand-off explicit across the launcher's retry process boundary.
 */
function latestContradictedSourceAttempt (progress, args) {
  if (args.source !== 'auto' || args.refresh) return null
  let candidates = []
  try {
    candidates = fs.readdirSync(progress, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('source-attempt-archive-v1-'))
      .sort((a, b) => b.name.localeCompare(a.name))
  } catch {
    return null
  }
  for (const candidate of candidates) {
    try {
      const archive = path.join(progress, candidate.name)
      const manifest = JSON.parse(fs.readFileSync(path.join(archive, 'archive-manifest.json'), 'utf8'))
      if (
        manifest?.version === 'source-attempt-archive-v1' &&
        manifest?.sourcePolicy === args.source &&
        Number(manifest?.requestedLimit) === args.limit &&
        ['mal', 'jikan'].includes(manifest?.actualSource) &&
        /source_anomaly$/.test(String(manifest?.reason || ''))
      ) return { archive, manifest }
    } catch {
      // Archive evidence is diagnostic. A malformed old directory must not prevent a new,
      // independently verified source observation from starting.
    }
  }
  return null
}

/**
 * MAL's Most Popular ranking, read from MyAnimeList itself.
 *
 * This is the primary source, and it is the same decision `export-mal-user.mjs` already made
 * for its own list ("Jikan's user animelist is unreliable; MAL's public load.json is what we
 * use"). Jikan is a proxy in front of MAL, so it adds a second thing that has to be up: on
 * 2026-08-15 every Jikan list route answered 504 `failed to connect to MyAnimeList` while
 * `topanime.php` served 200 and 244 KB of perfectly good HTML throughout.
 *
 * `topanime.php?type=bypopularity&limit=<offset>` pages 50 at a time — 200 requests for
 * 10,000, against Jikan's 400 at 25 — and its member counts are fresher than Jikan's cache.
 *
 * @param {number} limit
 * @param {(rows: any[]) => void} [onPage]
 * @param {any[]} [existing]
 * @returns {Promise<{ rows: any[], exhausted: boolean }>}
 */
function parseMalTopPage (html, { offset, limit, pageSize }) {
  const fromRank = offset + 1
  const toRank = Math.min(limit, offset + pageSize)
  const expected = toRank - fromRank + 1
  const trs = html.match(/<tr class="ranking-list">[\s\S]*?<\/tr>/g) || []
  if (!trs.length) {
    // A 200 challenge/maintenance page is not evidence that the popularity ranking ended.
    throw new Error(`MAL page ${offset} has no ranking rows; refusing to call an unstructured response an exhausted universe.`)
  }
  const byRank = new Map()
  for (const tr of trs) {
    const rank = malRankFromRow(tr)
    // Rows beyond a caller's final requested page do not affect the certified universe.
    if (!Number.isSafeInteger(rank) || rank < fromRank || rank > toRank) continue
    const malId = Number((tr.match(/myanimelist\.net\/anime\/(\d+)\//) || [])[1])
    const info = (tr.match(/<div class="information di-ib[^"]*">([\s\S]*?)<\/div>/) || [])[1] || ''
    const text = info.replace(/<[^>]+>/g, '|').replace(/\s+/g, ' ').trim()
    const membersText = (text.match(/([\d,]+)\s*members/i) || [])[1]
    const members = Number(String(membersText || '').replace(/,/g, ''))
    const title = decodeEntities((tr.match(/anime_ranking_h3"><a[^>]*>([^<]+)<\/a>/) || [])[1] || '')
    const type = (text.match(/^\|?\s*([A-Za-z]+)/) || [])[1] || ''
    if (!Number.isSafeInteger(malId) || malId <= 0 || !Number.isFinite(members) || members <= 0 || !title || !type || byRank.has(rank)) {
      throw new Error(`MAL page ${offset} has malformed or duplicate ranking row ${rank || '?'}`)
    }
    byRank.set(rank, { malId, rank, members, title, type })
  }
  if (byRank.size !== expected) {
    throw new Error(`MAL page ${offset} parsed ${byRank.size}/${expected} required ranking rows; refusing a hole in top ${limit}.`)
  }
  const rows = []
  const ids = new Set()
  for (let rank = fromRank; rank <= toRank; rank++) {
    const row = byRank.get(rank)
    if (!row || ids.has(row.malId)) throw new Error(`MAL page ${offset} has non-contiguous rank or duplicate MAL id.`)
    ids.add(row.malId)
    rows.push(row)
  }
  return { rows, exhausted: false }
}

async function fetchMalTopPage (url, parseOptions) {
  let lastError = null
  let lastEvidence = null
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html' } })
      const html = await res.text()
      lastEvidence = malResponseEvidence(url, res, html, null)
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const parsed = parseMalTopPage(html, parseOptions)
      return { page: { ...parsed, evidence: malResponseEvidence(url, res, html, parsed.rows) }, lastError: null }
    } catch (error) {
      lastError = error
      const wait = Math.min(60_000, 2000 * (2 ** attempt))
      console.warn(`  ${error?.message || error} ${url} — sleep ${Math.round(wait / 1000)}s (attempt ${attempt + 1}/5)`)
      await sleep(wait)
    }
  }
  return { page: null, lastError, evidence: lastEvidence }
}

async function fetchTopFromMal (limit, onPage, existing = [], onAnomaly = null) {
  const PAGE = 50
  const rows = [...existing]
  const seen = new Set(rows.map((r) => Number(r.malId)))
  const startOffset = rows.length
  if (startOffset > 0) console.log(`  resuming direct MAL source from offset ${startOffset} (${rows.length} ids cached)`)

  for (let offset = startOffset; rows.length < limit; offset += PAGE) {
    const cachedTail = offset > 0 ? rows.at(-1) : null
    // A page can shift upward at a boundary without producing a duplicate in the next page.
    // Re-reading the preceding rank makes that silent hole observable before we append anything.
    if (cachedTail) {
      const anchorUrl = `https://myanimelist.net/topanime.php?type=bypopularity&limit=${offset - 1}`
      const anchorResult = await fetchMalTopPage(anchorUrl, { offset: offset - 1, limit: offset, pageSize: PAGE })
      if (!anchorResult.page) {
        const receipt = onAnomaly?.({
          kind: 'boundary_anchor_unparseable',
          offset,
          checkpointRows: rows.length,
          cachedTail,
          anchor: anchorResult.evidence || sourceUnavailableEvidence(anchorUrl, anchorResult.lastError),
          page: null
        })
        console.error(`  MyAnimeList boundary anchor ${offset} could not be verified. Keeping ${rows.length} fully parsed ids for a same-source resume.${receipt ? ` Evidence: ${receipt}` : ''}`)
        console.error(`  ${anchorResult.lastError?.message || anchorResult.lastError || 'unknown anchor error'}`)
        return { rows, exhausted: false, source: 'mal', incompleteReason: anchorResult.evidence ? 'source_anomaly' : 'source_unavailable' }
      }
      const anchor = anchorResult.page.rows[0]
      if (!anchor || Number(anchor.malId) !== Number(cachedTail.malId)) {
        const receipt = onAnomaly?.({
          kind: 'boundary_anchor_mismatch',
          offset,
          checkpointRows: rows.length,
          cachedTail,
          anchor: anchorResult.page.evidence,
          page: null
        })
        console.error(`  MAL direct ranking boundary ${offset} changed from id ${cachedTail.malId} to ${anchor?.malId || 'unknown'}; refusing to splice pages.${receipt ? ` Evidence: ${receipt}` : ''}`)
        return { rows, exhausted: false, source: 'mal', incompleteReason: 'source_anomaly' }
      }
    }

    const url = `https://myanimelist.net/topanime.php?type=bypopularity&limit=${offset}`
    const pageRequest = await fetchMalTopPage(url, { offset, limit, pageSize: PAGE })
    const pageResult = pageRequest.page
    if (!pageResult) {
      const receipt = onAnomaly?.({
        kind: 'page_unparseable',
        offset,
        checkpointRows: rows.length,
        cachedTail,
        anchor: null,
        page: pageRequest.evidence || sourceUnavailableEvidence(url, pageRequest.lastError)
      })
      console.error(`  MyAnimeList page ${offset} could not be verified. Keeping ${rows.length} fully parsed ids for a same-source resume.${receipt ? ` Evidence: ${receipt}` : ''}`)
      console.error(`  ${pageRequest.lastError?.message || pageRequest.lastError || 'unknown page error'}`)
      return { rows, exhausted: false, source: 'mal', incompleteReason: pageRequest.evidence ? 'source_anomaly' : 'source_unavailable' }
    }
    for (const row of pageResult.rows) {
      if (seen.has(row.malId)) {
        const receipt = onAnomaly?.({
          kind: 'cross_page_duplicate',
          offset,
          checkpointRows: rows.length,
          cachedTail,
          duplicate: row,
          anchor: null,
          page: pageResult.evidence
        })
        console.error(`  MAL direct ranking duplicates id ${row.malId} at rank ${row.rank}; refusing to renumber the universe.${receipt ? ` Evidence: ${receipt}` : ''}`)
        return { rows, exhausted: false, source: 'mal', incompleteReason: 'source_anomaly' }
      }
      seen.add(row.malId)
      rows.push(row)
    }
    const page = offset / PAGE + 1
    if (page % 10 === 0 || rows.length >= limit) {
      console.log(`  MAL page ${page} (offset ${offset}) · ids=${rows.length}/${limit}`)
    }
    // Persist every fully verified source page. A process crash must not force a fresh
    // top-10k crawl or accidentally fall back to an older snapshot on the next retry.
    onPage?.(rows)
    if (rows.length < limit) await sleep(1000)
  }
  return { rows, exhausted: rows.length >= limit, source: 'mal' }
}

/**
 * MAL exposes paginated HTML, not an opaque snapshot cursor. A completed first pass is therefore
 * still only a candidate universe. Re-read every source page before mapping: only two complete
 * identical observations may become a strict benchmark's ranked input.
 */
async function verifyMalRankingStability (limit, expectedRows, onAnomaly = null) {
  if (!validTopRows(expectedRows, limit, MAL_PAGE_SIZE) || expectedRows.length !== limit) {
    throw new Error('Cannot revalidate a malformed direct-MAL ranking candidate.')
  }
  for (let offset = 0; offset < limit; offset += MAL_PAGE_SIZE) {
    const url = `https://myanimelist.net/topanime.php?type=bypopularity&limit=${offset}`
    const request = await fetchMalTopPage(url, { offset, limit, pageSize: MAL_PAGE_SIZE })
    if (!request.page) {
      const receipt = onAnomaly?.({
        kind: 'full_revalidation_page_unparseable',
        offset,
        checkpointRows: expectedRows.length,
        cachedTail: expectedRows.at(-1),
        anchor: null,
        page: request.evidence || sourceUnavailableEvidence(url, request.lastError)
      })
      console.error(`  MAL full revalidation could not read page ${offset}.${receipt ? ` Evidence: ${receipt}` : ''}`)
      return {
        stability: null,
        incompleteReason: request.evidence ? 'source_anomaly' : 'source_unavailable'
      }
    }
    const expectedPage = expectedRows.slice(offset, offset + request.page.rows.length)
    const mismatch = request.page.rows.findIndex((row, index) => !sameRankingRow(row, expectedPage[index]))
    if (mismatch >= 0 || expectedPage.length !== request.page.rows.length) {
      const receipt = onAnomaly?.({
        kind: 'full_revalidation_mismatch',
        offset,
        checkpointRows: expectedRows.length,
        cachedTail: expectedRows.at(-1),
        expectedPage,
        anchor: null,
        page: request.page.evidence
      })
      console.error(`  MAL full revalidation disagreed at rank ${offset + Math.max(0, mismatch) + 1}; refusing to certify a stitched ranking.${receipt ? ` Evidence: ${receipt}` : ''}`)
      return { stability: null, incompleteReason: 'source_anomaly' }
    }
    if (offset + MAL_PAGE_SIZE < limit) await sleep(1000)
  }
  return {
    stability: {
      version: MAL_RANKING_STABILITY_VERSION,
      source: 'mal',
      requestedLimit: limit,
      pages: Math.ceil(limit / MAL_PAGE_SIZE),
      verifiedAt: new Date().toISOString(),
      sourceRowsSha256: sourceRowsSha256(expectedRows)
    },
    incompleteReason: null
  }
}

/**
 * MAL's popularity ranking, via Jikan. Fallback only — see fetchTopFromMal.
 *
 * `/top/anime?filter=bypopularity` is MAL's own "Most Popular" page — members descending —
 * and Jikan caches it, so it is both the right list and a bounded fallback. It must not be
 * mixed page-by-page with direct MAL: the two sources update independently.
 *
 * Ordered by *members*, not score. `/top/anime` with no filter is score-ordered, which is a
 * different list — a highly rated 12-episode OVA outranks shows a hundred times more people
 * have seen, and that is not what "headline coverage" should mean.
 *
 * @param {number} limit
 * @param {(rows: any[]) => void} [onPage] called after each page so a long crawl can be resumed
 * @param {any[]} [existing] rows from an interrupted crawl; the next page is derived from them
 * @returns {Promise<{ rows: any[], exhausted: boolean }>} `exhausted` means MAL genuinely ran
 *   out of entries, as opposed to the crawl being cut short — the caller must not treat a
 *   short-because-broken crawl as a finished corpus.
 */
async function fetchTopByMembers (limit, onPage, existing = [], onAnomaly = null) {
  /** @type {Array<{ malId: number, rank: number, members: number, title: string, type: string }>} */
  const rows = [...existing]
  const seen = new Set(rows.map((r) => Number(r.malId)))
  const pages = Math.ceil(limit / JIKAN_PAGE_SIZE)
  const startPage = rows.length / JIKAN_PAGE_SIZE + 1
  if (!Number.isInteger(startPage)) throw new Error('Jikan checkpoint is not at a page boundary.')
  if (startPage > 1) console.log(`  resuming Jikan source from page ${startPage} (${rows.length} ids cached)`)
  for (let page = startPage; page <= pages && rows.length < limit; page++) {
    const url = jikanTopPageUrl(page)
    const cachedTail = rows.length ? rows.at(-1) : null
    if (cachedTail) {
      const anchorUrl = jikanTopPageUrl(page - 1)
      try {
        const anchorPayload = await fetchJson(anchorUrl, { retries: 4 })
        const anchor = jikanRowAtPopularityRank(anchorPayload, cachedTail.rank)
        if (!anchor || Number(anchor.mal_id) !== Number(cachedTail.malId)) {
          const receipt = onAnomaly?.({
            kind: 'boundary_anchor_mismatch',
            pageNumber: page,
            checkpointRows: rows.length,
            cachedTail,
            anchor: jikanResponseEvidence(anchorUrl, anchorPayload),
            page: null
          })
          console.error(`  Jikan ranking boundary ${cachedTail.rank}/${cachedTail.rank + 1} changed from id ${cachedTail.malId} to ${anchor?.mal_id || 'unknown'}; refusing to splice pages.${receipt ? ` Evidence: ${receipt}` : ''}`)
          return { rows, exhausted: false, source: 'jikan', incompleteReason: 'source_anomaly' }
        }
      } catch (error) {
        const receipt = onAnomaly?.({
          kind: 'boundary_anchor_unavailable',
          pageNumber: page,
          checkpointRows: rows.length,
          cachedTail,
          anchor: sourceUnavailableEvidence(anchorUrl, error),
          page: null
        })
        console.error(`  Jikan boundary anchor ${cachedTail.rank} could not be verified. Keeping ${rows.length} fully parsed ids for a same-source resume.${receipt ? ` Evidence: ${receipt}` : ''}`)
        console.error(`  ${error?.message || error}`)
        return { rows, exhausted: false, source: 'jikan', incompleteReason: 'source_unavailable' }
      }
    }
    let data
    try {
      data = await fetchJson(url, { retries: 4 })
    } catch (error) {
      // Preserve only complete prior pages. A later retry resumes this same declared Jikan
      // source; it must never splice a changing fallback page into a direct-MAL snapshot.
      const receipt = onAnomaly?.({
        kind: 'page_unavailable',
        pageNumber: page,
        checkpointRows: rows.length,
        cachedTail,
        anchor: null,
        page: sourceUnavailableEvidence(url, error)
      })
      console.error(`  Jikan page ${page} could not be verified. Keeping ${rows.length} fully parsed ids for a same-source resume.${receipt ? ` Evidence: ${receipt}` : ''}`)
      console.error(`  ${error?.message || error}`)
      return { rows, exhausted: false, source: 'jikan', incompleteReason: 'source_unavailable' }
    }
    const list = Array.isArray(data?.data) ? data.data : []
    const reportedPageSize = Number(data?.pagination?.items?.per_page)
    if (!Number.isSafeInteger(reportedPageSize) || reportedPageSize !== JIKAN_PAGE_SIZE) {
      const receipt = onAnomaly?.({
        kind: 'page_size_mismatch',
        pageNumber: page,
        checkpointRows: rows.length,
        cachedTail,
        anchor: null,
        page: jikanResponseEvidence(url, data)
      })
      console.error(`  Jikan page ${page} declares ${Number.isFinite(reportedPageSize) ? reportedPageSize : 'no'} items per page, not ${JIKAN_PAGE_SIZE}; refusing an unbounded rank window.${receipt ? ` Evidence: ${receipt}` : ''}`)
      return { rows, exhausted: false, source: 'jikan', incompleteReason: 'source_anomaly' }
    }
    const fromRank = rows.length + 1
    const toRank = Math.min(limit, rows.length + JIKAN_PAGE_SIZE)
    const expected = toRank - fromRank + 1
    if (list.length < expected) {
      const receipt = onAnomaly?.({
        kind: 'page_short',
        pageNumber: page,
        checkpointRows: rows.length,
        cachedTail,
        anchor: null,
        page: jikanResponseEvidence(url, data)
      })
      console.error(`  Jikan page ${page} has ${list.length}/${expected} required ranking rows; refusing a hole in top ${limit}.${receipt ? ` Evidence: ${receipt}` : ''}`)
      return { rows, exhausted: false, source: 'jikan', incompleteReason: 'source_anomaly' }
    }
    const pageRows = []
    const pageIds = new Set()
    for (const a of list) {
      const malId = Number(a?.mal_id)
      const rank = jikanPopularityRank(a)
      if (rank < fromRank || rank > toRank) continue
      const members = Number(a?.members)
      const title = String(a?.title || '').trim()
      const type = String(a?.type || '').trim()
      if (!Number.isSafeInteger(malId) || malId <= 0 || seen.has(malId) || pageIds.has(malId) ||
          !Number.isSafeInteger(rank) || !Number.isFinite(members) || members <= 0 || !title || !type) {
        const receipt = onAnomaly?.({
          kind: 'page_malformed_or_duplicate',
          pageNumber: page,
          checkpointRows: rows.length,
          cachedTail,
          row: a,
          anchor: null,
          page: jikanResponseEvidence(url, data)
        })
        console.error(`  Jikan page ${page} has malformed or duplicate ranking row ${rank || '?'}.${receipt ? ` Evidence: ${receipt}` : ''}`)
        return { rows, exhausted: false, source: 'jikan', incompleteReason: 'source_anomaly' }
      }
      pageIds.add(malId)
      pageRows.push({
        malId,
        rank,
        members,
        title,
        type
      })
    }
    pageRows.sort((a, b) => a.rank - b.rank)
    if (pageRows.length !== expected || pageRows.some((row, index) => row.rank !== fromRank + index)) {
      const receipt = onAnomaly?.({
        kind: 'page_non_contiguous',
        pageNumber: page,
        checkpointRows: rows.length,
        cachedTail,
        anchor: null,
        page: jikanResponseEvidence(url, data)
      })
      console.error(`  Jikan page ${page} has non-contiguous popularity ranks; refusing to renumber the universe.${receipt ? ` Evidence: ${receipt}` : ''}`)
      return { rows, exhausted: false, source: 'jikan', incompleteReason: 'source_anomaly' }
    }
    for (const row of pageRows) {
      seen.add(row.malId)
      rows.push(row)
    }
    if (page % 10 === 0 || page === pages) {
      console.log(`  Jikan page ${page}/${pages} · ids=${rows.length}`)
    }
    // See the direct-MAL counterpart: only complete, rank-contiguous pages checkpoint.
    onPage?.(rows)
    if (data?.pagination && data.pagination.has_next_page === false) {
      if (rows.length < limit) {
        console.error(`  Jikan reports no further pages at ${page} before rank ${limit}; refusing a short certified universe.`)
        return { rows, exhausted: false, source: 'jikan' }
      }
    }
    if (page < pages) await sleep(JIKAN_SLEEP_MS)
  }
  return { rows, exhausted: rows.length >= limit, source: 'jikan' }
}

async function verifyJikanRankingStability (limit, expectedRows, onAnomaly = null) {
  if (!validTopRows(expectedRows, limit, JIKAN_PAGE_SIZE) || expectedRows.length !== limit) {
    throw new Error('Cannot revalidate a malformed Jikan ranking candidate.')
  }
  const replay = await fetchTopByMembers(limit, null, [], onAnomaly)
  if (!replay.exhausted || replay.rows.length !== expectedRows.length) {
    console.error('  Jikan full revalidation did not produce a complete independent pass.')
    return { stability: null, incompleteReason: replay.incompleteReason || 'source_unavailable' }
  }
  const mismatch = replay.rows.findIndex((row, index) => !sameRankingRow(row, expectedRows[index]))
  if (mismatch >= 0) {
    const receipt = onAnomaly?.({
      kind: 'full_revalidation_mismatch',
      pageNumber: Math.floor(mismatch / JIKAN_PAGE_SIZE) + 1,
      checkpointRows: expectedRows.length,
      cachedTail: expectedRows.at(-1),
      expectedRow: expectedRows[mismatch],
      replayRow: replay.rows[mismatch],
      anchor: null,
      page: null
    })
    console.error(`  Jikan full revalidation disagreed at rank ${mismatch + 1}; refusing to certify a stitched ranking.${receipt ? ` Evidence: ${receipt}` : ''}`)
    return { stability: null, incompleteReason: 'source_anomaly' }
  }
  return {
    stability: {
      version: MAL_RANKING_STABILITY_VERSION,
      source: 'jikan',
      requestedLimit: limit,
      pages: Math.ceil(limit / JIKAN_PAGE_SIZE),
      verifiedAt: new Date().toISOString(),
      sourceRowsSha256: sourceRowsSha256(expectedRows)
    },
    incompleteReason: null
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
  const id = Number(media?.id)
  const hasTitle = Object.values(media?.title || {}).some((title) => String(title || '').trim())
  if (!Number.isSafeInteger(id) || id <= 0 || !ANILIST_RELEASE_STATUSES.has(String(media?.status || '').toUpperCase())) return false
  if (!hasTitle || !Array.isArray(media?.relations?.edges)) return false
  return media.relations.edges.every((edge) => {
    const node = edge?.node
    if (node?.id == null) return true
    return Number.isSafeInteger(Number(node.id)) && Number(node.id) > 0 && !!String(node?.type || '').trim()
  })
}

/** Every cached/live batch must be a subset of precisely the request it claims to answer. */
function validAniListBatchMedia (media, ids, { identityField }) {
  if (!Array.isArray(media)) return false
  const allowed = new Set(ids.map(Number))
  const seen = new Set()
  return media.every((entry) => {
    const identity = Number(entry?.[identityField])
    if (!hasCompleteAniListMedia(entry) || !Number.isSafeInteger(identity) || identity <= 0 ||
        !allowed.has(identity) || seen.has(identity)) return false
    seen.add(identity)
    return true
  })
}

function readCachedAniListBatch (file, ids, { kind, identityField }) {
  try {
    const cached = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (
      cached?.version !== ANILIST_BATCH_CACHE_VERSION ||
      cached?.projection !== ANILIST_MEDIA_PROJECTION ||
      cached?.fieldsSha256 !== ANILIST_MEDIA_FIELDS_SHA256 ||
      cached?.kind !== kind ||
      cached?.identityField !== identityField ||
      !Array.isArray(cached.ids) ||
      cached.ids.length !== ids.length ||
      !cached.ids.every((id, i) => Number(id) === Number(ids[i])) ||
      !Array.isArray(cached.media)
    ) return null
    if (!validAniListBatchMedia(cached.media, ids, { identityField })) return null
    return cached.media
  } catch {
    return null
  }
}

function writeCachedAniListBatch (file, ids, media, { kind, identityField }) {
  if (!validAniListBatchMedia(media, ids, { identityField })) {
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
    savedAt: new Date().toISOString(),
    ids,
    media
  }))
  fs.renameSync(tmp, file)
}

async function fetchAniListByMalIds (token, malIds, cacheDir = '') {
  /** @type {Map<number, any>} */
  const byMal = new Map()
  const chunk = 50
  const batches = Math.ceil(malIds.length / chunk)
  for (let i = 0; i < malIds.length; i += chunk) {
    const slice = malIds.slice(i, i + chunk)
    const n = Math.floor(i / chunk) + 1
    const cacheOptions = { kind: 'mal', identityField: 'idMal' }
    const cacheFile = cacheDir ? batchCachePath(cacheDir, slice, n, cacheOptions.kind) : ''
    let media = cacheFile ? readCachedAniListBatch(cacheFile, slice, cacheOptions) : null
    const fromCache = !!media
    if (!media) {
      const res = await alGraphql(token, `
        query ($ids: [Int]) {
          Page(page: 1, perPage: 50) {
            media(idMal_in: $ids, type: ANIME) { ${MEDIA_FIELDS} }
          }
        }
      `, { ids: slice })
      media = res.data?.Page?.media || []
      if (!validAniListBatchMedia(media, slice, cacheOptions)) {
        throw new Error(`AniList batch ${n}/${batches} returned incomplete, out-of-request, or duplicate strict metadata; retry export.`)
      }
      if (cacheFile) writeCachedAniListBatch(cacheFile, slice, media, cacheOptions)
    }
    for (const m of media) {
      if (m?.idMal) byMal.set(Number(m.idMal), m)
    }
    if (n % 10 === 0 || n === batches) {
      console.log(`  AniList batch ${n}/${batches} · mapped=${byMal.size}/${malIds.length}${fromCache ? ' (checkpoint)' : ''}`)
    }
    if (!fromCache && i + chunk < malIds.length) await sleep(700)
  }
  return byMal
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
  const chunk = 50
  const batches = Math.ceil(anilistIds.length / chunk)
  for (let i = 0; i < anilistIds.length; i += chunk) {
    const slice = anilistIds.slice(i, i + chunk)
    const n = Math.floor(i / chunk) + 1
    const cacheOptions = { kind: 'anilist', identityField: 'id' }
    const cacheFile = cacheDir ? batchCachePath(cacheDir, slice, n, cacheOptions.kind) : ''
    let media = cacheFile ? readCachedAniListBatch(cacheFile, slice, cacheOptions) : null
    const fromCache = !!media
    if (!media) {
      const res = await alGraphql(token, `
        query ($ids: [Int]) {
          Page(page: 1, perPage: 50) {
            media(id_in: $ids, type: ANIME) { ${MEDIA_FIELDS} }
          }
        }
      `, { ids: slice })
      media = res.data?.Page?.media || []
      if (!validAniListBatchMedia(media, slice, cacheOptions)) {
        throw new Error(`AniList fallback-metadata batch ${n}/${batches} returned incomplete, out-of-request, or duplicate strict metadata; retry export.`)
      }
      if (cacheFile) writeCachedAniListBatch(cacheFile, slice, media, cacheOptions)
    }
    for (const mediaEntry of media) {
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

function anizipResolutionRecord (malId, response) {
  const id = Number(response?.mappings?.anilist_id)
  const mapped = Number.isSafeInteger(id) && id > 0
  return {
    version: ANIZIP_FALLBACK_CACHE_VERSION,
    endpoint: `${ANIZIP}/mappings?mal_id=${Number(malId)}`,
    malId: Number(malId),
    outcome: mapped ? 'mapped' : 'unmapped',
    anilistId: mapped ? id : null,
    // A successful response with no usable id is a named exclusion, not a swallowed 5xx.
    reason: mapped ? null : 'ani_zip_no_valid_anilist_id',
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
  const mappedId = Number(record?.response?.mappings?.anilist_id)
  if (record.outcome === 'mapped') return Number.isSafeInteger(mappedId) && mappedId > 0 && Number(record.anilistId) === mappedId && record.reason == null
  return !Number.isSafeInteger(mappedId) && record.anilistId == null && record.reason === 'ani_zip_no_valid_anilist_id'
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
        response = await fetchJson(`${ANIZIP}/mappings?mal_id=${malId}`, { retries: 4 })
      } catch (error) {
        throw new Error(`ani.zip resolver transport failed for MAL ${malId}; aborting rather than mark it unmapped: ${error?.message || error}`)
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
function entryFromAni (m, popularity, { malIdentityEvidence = null } = {}) {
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
    // Usually the full AniList record itself carries idMal. When an AniList record no
    // longer publishes that field, keep the exact ani.zip response which bridged this MAL
    // row to its immutable AniList id instead of smuggling in a guessed identity.
    malIdentityEvidence,
    // Kept so a coverage report can bucket by popularity — a miss in the top 100 and a miss
    // at 9,800 are not the same result and should never average together silently.
    malRank: popularity.rank,
    malMembers: popularity.members,
    malType: popularity.type
  }
}

function fallbackMalIdentityEvidence (hit, row, media) {
  const response = hit?.mappings
  const malId = Number(row?.malId)
  const anilistId = Number(media?.id)
  const mappedId = Number(response?.mappings?.anilist_id)
  if (!Number.isSafeInteger(malId) || malId <= 0 || !Number.isSafeInteger(anilistId) || anilistId <= 0 || mappedId !== anilistId) {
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

/**
 * A strict top-N certificate must account for every source rank exactly once: either an
 * AniList target or an explicitly pinned no-mapping resolver response. This prevents a
 * convenient smaller `--expect` denominator from hiding a dropped popular title.
 */
function topMALUniverseIssues (top, entries, unmapped, fallbackUnmapped, rankingSource) {
  const issues = []
  const pageSize = rankingSource === 'mal' ? 50 : JIKAN_PAGE_SIZE
  if (!validTopRows(top, top.length, pageSize)) issues.push('source_rows_invalid')
  const sourceById = new Map(top.map((row) => [Number(row.malId), row]))
  const sourceRanks = new Set(top.map((row) => Number(row.rank)))
  const accountedIds = new Set()
  const accountedRanks = new Set()
  for (const entry of entries) {
    const malId = Number(entry?.idMal)
    const rank = Number(entry?.malRank)
    const source = sourceById.get(malId)
    if (!source || source.rank !== rank || accountedIds.has(malId) || accountedRanks.has(rank)) {
      issues.push(`entry_source_partition_invalid:${entry?.id ?? 'unknown'}`)
      continue
    }
    accountedIds.add(malId)
    accountedRanks.add(rank)
  }
  for (const row of unmapped) {
    const malId = Number(row?.malId)
    const rank = Number(row?.rank)
    const source = sourceById.get(malId)
    const evidence = fallbackUnmapped.get(malId)
    if (!source || source.rank !== rank || accountedIds.has(malId) || accountedRanks.has(rank) ||
        !validAnizipResolutionRecord(evidence, malId) || evidence.outcome !== 'unmapped') {
      issues.push(`unmapped_source_partition_invalid:${malId || 'unknown'}`)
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
function exporterSelftest () {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-mal-export-selftest-'))
  try {
    const media = {
      id: 101,
      idMal: 202,
      status: 'FINISHED',
      title: { romaji: 'Fixture' },
      relations: { edges: [{ relationType: 'SEQUEL', node: { id: 102, type: 'ANIME' } }] }
    }
    const ids = [202]
    const options = { kind: 'mal', identityField: 'idMal' }
    const file = batchCachePath(dir, ids, 1, options.kind)
    // A historic cache has matching ids but no status/end-date/type-projection contract.
    fs.writeFileSync(file, JSON.stringify({ version: 1, malIds: ids, media }))
    assert.equal(readCachedAniListBatch(file, ids, options), null)
    writeCachedAniListBatch(file, ids, [media], options)
    assert.deepEqual(readCachedAniListBatch(file, ids, options), [media])
    const stale = JSON.parse(fs.readFileSync(file, 'utf8'))
    stale.fieldsSha256 = 'not-the-current-projection'
    fs.writeFileSync(file, JSON.stringify(stale))
    assert.equal(readCachedAniListBatch(file, ids, options), null)
    assert.equal(hasCompleteAniListMedia({ ...media, status: null }), false)
    assert.equal(hasCompleteAniListMedia({ ...media, relations: null }), false)
    assert.equal(hasCompleteAniListMedia({ ...media, title: {} }), false)
    assert.equal(validAniListBatchMedia([media], ids, options), true)
    assert.equal(validAniListBatchMedia([{ ...media, idMal: 999 }], ids, options), false)
    assert.equal(validAniListBatchMedia([media, { ...media, id: 102 }], ids, options), false)
    const fallbackOptions = { kind: 'anilist', identityField: 'id' }
    assert.equal(validAniListBatchMedia([media], [101], fallbackOptions), true)
    assert.equal(validAniListBatchMedia([media, { ...media, idMal: 303 }], [101], fallbackOptions), false)

    // Jikan's score rank deliberately disagrees with its popularity rank for this real
    // response shape. The strict ranking must consume only the latter.
    const jikanPayload = {
      mal_id: 16498,
      rank: 126,
      popularity: 1,
      members: 4_420_979,
      title: 'Shingeki no Kyojin',
      type: 'TV'
    }
    assert.equal(jikanPopularityRank(jikanPayload), 1)
    assert.notEqual(jikanPopularityRank(jikanPayload), jikanPayload.rank)
    assert.equal(jikanTopPageUrl(2), `${JIKAN}/top/anime?filter=bypopularity&page=2`)
    assert.equal(jikanRowAtPopularityRank({ data: [jikanPayload] }, 1), jikanPayload)
    assert.equal(jikanRowAtPopularityRank({ data: [jikanPayload, { ...jikanPayload }] }, 1), null)
    const jikanRows = [
      { malId: 16498, rank: jikanPopularityRank(jikanPayload), members: jikanPayload.members, title: jikanPayload.title, type: jikanPayload.type },
      { malId: 1535, rank: jikanPopularityRank({ popularity: 2 }), members: 4_358_950, title: 'Death Note', type: 'TV' }
    ]
    assert.equal(validTopRows(jikanRows, 2, JIKAN_PAGE_SIZE), true)
    assert.equal(validTopRows(jikanRows.slice(0, 1), 2, JIKAN_PAGE_SIZE), false)
    assert.equal(validTopRows([
      { malId: 1, rank: 1, members: 99, title: 'First', type: 'TV' },
      { malId: 2, rank: 2, members: 100, title: 'Second', type: 'TV' }
    ], 2, 50), false, 'members_desc cache must not accept an increasing member count')
    const rankingFile = path.join(dir, 'top-members-2.json')
    const rankingArgs = { source: 'auto', limit: 2 }
    writeTopCache(rankingFile, rankingArgs, jikanRows, true, 'jikan')
    assert.deepEqual(readTopCache(rankingFile, rankingArgs), { rows: jikanRows, complete: true, actualSource: 'jikan' })
    const staleRanking = JSON.parse(fs.readFileSync(rankingFile, 'utf8'))
    staleRanking.rows[0].rank = jikanPayload.rank
    fs.writeFileSync(rankingFile, JSON.stringify(staleRanking))
    assert.equal(readTopCache(rankingFile, rankingArgs), null)
    const restartCache = path.join(dir, 'top-members-restart-2.json')
    writeTopCache(restartCache, rankingArgs, jikanRows, false, 'jikan')
    const restartArchive = archiveSourceCandidateForRestart(restartCache, {
      args: rankingArgs,
      source: 'jikan',
      rows: jikanRows,
      reason: 'crawl_source_anomaly',
      evidenceDir: path.join(dir, 'jikan-source-anomalies-v1')
    })
    assert.ok(restartArchive)
    assert.equal(fs.existsSync(restartCache), false, 'a contradicted prefix must not remain the next retry checkpoint')
    const restartManifest = JSON.parse(fs.readFileSync(path.join(restartArchive, 'archive-manifest.json'), 'utf8'))
    assert.equal(restartManifest.reason, 'crawl_source_anomaly')
    assert.equal(restartManifest.candidateRowsSha256, sourceRowsSha256(jikanRows))
    assert.deepEqual(
      readTopCache(path.join(restartArchive, path.basename(restartCache)), rankingArgs),
      { rows: jikanRows, complete: false, actualSource: 'jikan' }
    )
    assert.equal(latestContradictedSourceAttempt(dir, rankingArgs)?.archive, restartArchive)
    assert.equal(latestContradictedSourceAttempt(dir, { ...rankingArgs, refresh: true }), null)

    const malRow = (rankTag) => `<tr class="ranking-list">
      <${rankTag} class="lightLink top-anime-rank-text">1</${rankTag}>
      <a href="https://myanimelist.net/anime/202/Fixture"></a>
      <div class="detail"><div class="di-ib clearfix"><h3 class="fl-l fs14 fw-b anime_ranking_h3"><a href="#">Fixture</a></h3></div><br>
      <div class="information di-ib mt4">TV (1 eps)<br>Jan 2000<br>1,000 members</div></div>
    </tr>`
    for (const rankTag of ['i', 'span']) {
      assert.deepEqual(
        parseMalTopPage(malRow(rankTag), { offset: 0, limit: 1, pageSize: 50 }).rows,
        [{ malId: 202, rank: 1, members: 1000, title: 'Fixture', type: 'TV' }],
        `MAL ${rankTag} rank markup parses exactly`
      )
    }
    const anomalyEvidence = {
      url: 'https://myanimelist.net/topanime.php?type=bypopularity&limit=50',
      status: 200,
      fetchedAt: '2026-09-04T00:00:00.000Z',
      responseSha256: crypto.createHash('sha256').update(malRow('span')).digest('hex'),
      rows: [{ malId: 202, rank: 51, members: 1000, title: 'Fixture', type: 'TV' }],
      html: malRow('span')
    }
    const anomalyFile = writeMalSourceAnomaly(path.join(dir, 'mal-source-anomalies-v1'), {
      requestedLimit: 100,
      sourcePolicy: 'auto',
      kind: 'cross_page_duplicate',
      offset: 50,
      checkpointRows: 50,
      cachedTail: { malId: 202, rank: 50, members: 1000, title: 'Fixture', type: 'TV' },
      duplicate: anomalyEvidence.rows[0],
      anchor: null,
      page: anomalyEvidence
    })
    const anomaly = JSON.parse(fs.readFileSync(anomalyFile, 'utf8'))
    assert.equal(anomaly.kind, 'cross_page_duplicate')
    assert.equal(anomaly.page.html, undefined)
    assert.ok(anomaly.htmlFiles.page)
    assert.ok(fs.existsSync(path.join(path.dirname(anomalyFile), anomaly.htmlFiles.page)))
    const jikanAnomalyFile = writeJikanSourceAnomaly(path.join(dir, 'jikan-source-anomalies-v1'), {
      requestedLimit: 100,
      sourcePolicy: 'auto',
      kind: 'boundary_anchor_mismatch',
      pageNumber: 3,
      checkpointRows: 50,
      cachedTail: { malId: 202, rank: 50 },
      anchor: jikanResponseEvidence('https://api.jikan.moe/v4/top/anime?page=2', { data: [jikanPayload] }),
      page: null
    })
    const jikanAnomaly = JSON.parse(fs.readFileSync(jikanAnomalyFile, 'utf8'))
    assert.equal(jikanAnomaly.version, 'jikan-ranking-source-anomaly-v1')
    assert.equal(jikanAnomaly.anchor.responseSha256, jikanResponseEvidence('x', { data: [jikanPayload] }).responseSha256)
    const jikanUnavailableFile = writeJikanSourceAnomaly(path.join(dir, 'jikan-source-anomalies-v1'), {
      requestedLimit: 100,
      sourcePolicy: 'auto',
      kind: 'page_unavailable',
      pageNumber: 3,
      checkpointRows: 50,
      cachedTail: { malId: 202, rank: 50 },
      anchor: null,
      page: sourceUnavailableEvidence('https://api.jikan.moe/v4/top/anime?page=3', new Error('HTTP 504'))
    })
    const jikanUnavailable = JSON.parse(fs.readFileSync(jikanUnavailableFile, 'utf8'))
    assert.match(jikanUnavailable.page.error, /HTTP 504/)

    const evidence = fallbackMalIdentityEvidence(
      { mappings: { mappings: { anilist_id: 101 } } },
      { malId: 202 },
      media
    )
    assert.equal(evidence.malId, 202)
    assert.equal(evidence.anilistId, 101)
    assert.throws(() => fallbackMalIdentityEvidence(
      { mappings: { mappings: { anilist_id: 999 } } },
      { malId: 202 },
      media
    ))
    const unmappedEvidence = anizipResolutionRecord(303, { mappings: {} })
    assert.equal(validAnizipResolutionRecord(unmappedEvidence, 303), true)
    writeCachedAnizipResolution(path.join(dir, 'ani.zip'), unmappedEvidence)
    assert.deepEqual(readCachedAnizipResolution(path.join(dir, 'ani.zip'), 303), unmappedEvidence)
    const sourceRows = [
      { malId: 202, rank: 1, members: 1_000, title: 'Fixture', type: 'TV' },
      { malId: 303, rank: 2, members: 900, title: 'Explicitly unmapped', type: 'OVA' }
    ]
    const mappedEntry = entryFromAni(media, sourceRows[0])
    assert.deepEqual(
      topMALUniverseIssues(sourceRows, [mappedEntry], [sourceRows[1]], new Map([[303, unmappedEvidence]]), 'jikan'),
      []
    )
    assert.ok(topMALUniverseIssues(sourceRows, [mappedEntry], [], new Map(), 'jikan').includes('source_universe_not_exhaustively_partitioned'))
    assert.throws(() => parseArgs(['--limit', '1.5']))
    assert.throws(() => parseArgs(['--source', 'not-a-source']))
    console.log('MAL top exporter self-test: source rank, cache, batch, and fallback identity guards passed')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

async function main () {
  const args = parseArgs(process.argv.slice(2))
  if (args.selftest) {
    exporterSelftest()
    return
  }
  fs.mkdirSync(args.progress, { recursive: true })
  const cachePath = path.join(args.progress, `top-members-${args.limit}.json`)
  const anomalyDir = path.join(args.progress, 'mal-source-anomalies-v1')
  const jikanAnomalyDir = path.join(args.progress, 'jikan-source-anomalies-v1')
  const aniListCacheDir = path.join(args.progress, 'anilist-idmal-batches-v2')
  const fallbackMetadataCacheDir = path.join(args.progress, 'anilist-id-batches-v2')
  const anizipFallbackCacheDir = path.join(args.progress, 'anizip-fallback-v1')
  if (args.refresh) {
    // Clear the exact source checkpoints before the first fresh request. Otherwise a crash
    // before the new crawl reaches its first checkpoint lets the next (non-refresh) retry
    // reuse a previous ranking or mapping snapshot.
    fs.rmSync(cachePath, { force: true })
    fs.rmSync(aniListCacheDir, { recursive: true, force: true })
    fs.rmSync(fallbackMetadataCacheDir, { recursive: true, force: true })
    fs.rmSync(anizipFallbackCacheDir, { recursive: true, force: true })
  }

  /** @type {Array<{ malId: number, rank: number, members: number, title: string, type: string }>} */
  let top
  /** @type {any[]} */
  let cached = []
  const priorContradiction = latestContradictedSourceAttempt(args.progress, args)
  // `auto` starts with direct MAL, but after a preserved direct contradiction it switches only
  // to a *clean* Jikan rank-1 attempt. No page from either archived/direct candidate is reused.
  let rankingSource = args.source === 'jikan' || priorContradiction ? 'jikan' : 'mal'
  const recordMalAnomaly = (event) => {
    try {
      return writeMalSourceAnomaly(anomalyDir, {
        requestedLimit: args.limit,
        sourcePolicy: args.source,
        ...event
      })
    } catch (error) {
      // Evidence persistence must not turn a bad upstream page into an accepted one.
      console.error(`  Could not persist MAL source-anomaly evidence: ${error?.message || error}`)
      return null
    }
  }
  const recordJikanAnomaly = (event) => {
    try {
      return writeJikanSourceAnomaly(jikanAnomalyDir, {
        requestedLimit: args.limit,
        sourcePolicy: args.source,
        ...event
      })
    } catch (error) {
      console.error(`  Could not persist Jikan source-anomaly evidence: ${error?.message || error}`)
      return null
    }
  }
  const archiveContradictedCandidate = (source, rows, reason) => {
    const evidenceDir = source === 'jikan' ? jikanAnomalyDir : anomalyDir
    const archive = archiveSourceCandidateForRestart(cachePath, {
      args,
      source,
      rows,
      reason,
      evidenceDir
    })
    if (archive) {
      console.error(`Archived contradictory ${source} source candidate → ${archive}`)
      console.error('The next retry will start a new source observation at rank 1; no cached prefix will be spliced into it.')
    }
    return archive
  }
  if (!args.refresh && fs.existsSync(cachePath)) {
    const checkpoint = readTopCache(cachePath, args)
    if (checkpoint) {
      cached = checkpoint.rows
      // A source cache is a resumable candidate, never a pre-certified snapshot. Even a full
      // cache must repeat every page before its rows can be mapped into a strict library.
      if (checkpoint.complete && cached.length >= args.limit) {
        console.log(`Revalidating cached ${checkpoint.actualSource} ranking candidate before use: ${cached.length} ids (${cachePath})`)
      }
      rankingSource = checkpoint.actualSource
    } else {
      console.warn(`Ignoring stale or malformed ranking checkpoint: ${cachePath}`)
    }
  }
  if (priorContradiction && cached.length === 0 && rankingSource === 'jikan') {
    console.warn(
      `${priorContradiction.manifest.actualSource === 'mal' ? 'Direct MAL' : 'Jikan'} source attempt ${path.basename(priorContradiction.archive)} contradicted its own ranking; ` +
      'starting a clean Jikan fallback from rank 1 (never mixing source pages).'
    )
  }
  // A source cache is a resumable candidate, never the answer. Treating it as final is how a
  // 10,000-entry corpus quietly becomes a 25-entry one after an upstream hiccup. Even a full
  // candidate takes the no-op crawl path followed by a complete second source pass below.
  console.log(
    cached.length
      ? `Resuming crawl: ${cached.length}/${args.limit} ids cached`
      : `Crawling MAL top ${args.limit} by members…`
  )
  const writeCache = (rows) => writeTopCache(cachePath, args, rows, false, rankingSource)
  let crawl
  if (rankingSource === 'jikan') {
    crawl = await fetchTopByMembers(args.limit, writeCache, cached, recordJikanAnomaly)
  } else {
    console.log('  source: myanimelist.net/topanime.php (direct)')
    crawl = await fetchTopFromMal(args.limit, writeCache, cached, recordMalAnomaly)
    if (!crawl.exhausted && crawl.rows.length < args.limit && args.source === 'auto') {
      if (crawl.rows.length === 0) {
        // A fallback is safe only before a single direct-MAL row has been accepted. Once
        // that source has a checkpoint, mixing Jikan's moving pagination would produce an
        // untraceable hybrid ranking rather than either authoritative source.
        console.warn('  Direct MAL yielded no verified page — restarting the whole universe from Jikan.')
        rankingSource = 'jikan'
        crawl = await fetchTopByMembers(args.limit, writeCache, [], recordJikanAnomaly)
      } else {
        console.warn(`  Direct MAL paused after ${crawl.rows.length} verified rows; retaining the candidate until its failure reason decides resume versus fresh restart.`)
      }
    }
  }
  top = crawl.rows
  if (crawl.incompleteReason === 'source_anomaly') {
    archiveContradictedCandidate(rankingSource, top, 'crawl_source_anomaly')
    // A retryable, distinct code lets a current launcher explain that this was an honest
    // fresh-attempt rotation rather than a transport checkpoint resume.
    process.exit(SOURCE_ANOMALY_EXIT_CODE)
  }
  writeTopCache(cachePath, args, top, false, rankingSource)
  console.log(`Cached ${top.length} source-candidate ids → ${cachePath}`)
  if (top.length < args.limit) {
    // Non-zero so a launcher's retry loop keeps waiting instead of probing a stub corpus.
    console.error('')
    console.error(`Crawl incomplete: ${top.length}/${args.limit}. ${rankingSource} did not produce a complete verified universe.`)
    console.error('Progress is cached; re-run to resume from the next page.')
    process.exit(2)
  }
  if (!top.length) {
    throw new Error(
      'No rows from either ranking source. MAL topanime.php and Jikan both failed — ' +
      'check myanimelist.net directly. A partial crawl is cached and will be resumed.'
    )
  }
  if (top.length !== args.limit || !validTopRows(top, args.limit, rankingSource === 'mal' ? MAL_PAGE_SIZE : JIKAN_PAGE_SIZE)) {
    throw new Error(`Certified MAL universe must contain exactly ${args.limit} contiguous ranking rows; got ${top.length}.`)
  }

  const stabilityResult = rankingSource === 'mal'
    ? await verifyMalRankingStability(args.limit, top, recordMalAnomaly)
    : await verifyJikanRankingStability(args.limit, top, recordJikanAnomaly)
  if (!stabilityResult.stability) {
    if (stabilityResult.incompleteReason === 'source_anomaly') {
      archiveContradictedCandidate(rankingSource, top, 'full_revalidation_source_anomaly')
      console.error('The contradictory source candidate was archived; the next retry starts a new source observation at rank 1.')
    } else {
      console.error('The source candidate remains cached for a same-source retry; no AniList mapping or probe will begin.')
    }
    console.error(`Ranking revalidation incomplete: ${rankingSource} did not repeat the complete source universe exactly.`)
    process.exit(stabilityResult.incompleteReason === 'source_anomaly' ? SOURCE_ANOMALY_EXIT_CODE : 2)
  }
  const rankingStability = stabilityResult.stability
  console.log(`Repeated full ${rankingSource} source pass agrees with all ${top.length} ranking rows.`)

  const token = readToken()
  console.log(`Mapping ${top.length} MAL ids through AniList idMal_in…`)
  const aniByMal = await fetchAniListByMalIds(token, top.map((r) => r.malId), aniListCacheDir)

  const missing = top.filter((r) => !aniByMal.has(r.malId)).map((r) => r.malId)
  console.log(`AniList mapped ${aniByMal.size}/${top.length}; ${missing.length} left for ani.zip`)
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
      addUniqueEntry(entryFromAni(m, row), row, 'anilist_idMal_in')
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
    const malIdentityEvidence = reportedMalId == null ? fallbackMalIdentityEvidence(hit, row, media) : null
    addUniqueEntry(entryFromAni(media, row, { malIdentityEvidence }), row, 'ani_zip_then_anilist_id')
  }

  // Popularity order, so the report reads top-down and a regression near the head is
  // impossible to miss behind nine thousand rows of tail.
  const entries = [...byId.values()].sort((a, b) => (a.malRank || 1e9) - (b.malRank || 1e9))

  // Do this before publishing library-all.json. A benchmark that quietly starts with one
  // unknown release status or an untyped relation is worse than a delayed benchmark because
  // it can turn a mutable/unproven fact into a seemingly precise percentage.
  const incomplete = entries.filter((entry) => {
    if (!Number.isSafeInteger(Number(entry?.id)) || !Number.isSafeInteger(Number(entry?.idMal)) || Number(entry.idMal) <= 0) return true
    if (!ANILIST_RELEASE_STATUSES.has(String(entry?.mediaStatus || '').toUpperCase())) return true
    if (!Array.isArray(entry?.relations?.edges)) return true
    const identity = entry?.malIdentityEvidence
    if (identity != null) {
      if (identity?.version !== 'ani-zip-mapping-v1' || Number(identity.malId) !== Number(entry.idMal) ||
          Number(identity.anilistId) !== Number(entry.id) ||
          identity.endpoint !== `${ANIZIP}/mappings?mal_id=${Number(entry.idMal)}` ||
          identity.responseSha256 !== crypto.createHash('sha256').update(JSON.stringify(identity.response)).digest('hex') ||
          Number(identity.response?.mappings?.anilist_id) !== Number(entry.id)) return true
    }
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
  const universeIssues = topMALUniverseIssues(top, entries, unmapped, fallbackUnmapped, rankingSource)
  if (universeIssues.length) {
    throw new Error(`Refusing to publish a non-exhaustive MAL top-${args.limit} universe: ${universeIssues.slice(0, 8).join(', ')}`)
  }
  const unmappedMalRows = unmapped.map((row) => ({
    ...row,
    anizipResolution: fallbackUnmapped.get(Number(row.malId))
  }))
  const byType = {}
  for (const e of entries) byType[e.format || '?'] = (byType[e.format || '?'] || 0) + 1

  const payload = {
    schemaVersion: LIBRARY_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    viewer: { source: `${rankingSource}-top-members+anilist+anizip`, orderedBy: 'members desc' },
    seedId: null,
    statuses: ['PLANNING'],
    format: 'ALL',
    limit: args.limit,
    count: entries.length,
    malRows: top.length,
    malRanking: {
      version: 'mal-top-members-v2',
      source: rankingSource,
      requestedLimit: args.limit,
      ordering: MAL_RANKING_ORDER,
      sourceRowsSha256: sourceRowsSha256(top),
      sourceStability: rankingStability,
      sourceRows: top
    },
    anilistMapped: aniByMal.size,
    anizipRecovered: fallback.size,
    anizipMetadataPinned: fallbackAniById.size,
    unmappedMalIds: unmapped.map((r) => r.malId),
    unmappedMalRows,
    membersRange: entries.length
      ? { top: entries[0]?.malMembers ?? null, bottom: entries[entries.length - 1]?.malMembers ?? null }
      : null,
    formatCounts: byType,
    entries
  }
  fs.mkdirSync(path.dirname(args.out), { recursive: true })
  fs.writeFileSync(args.out, JSON.stringify(payload, null, 2))
  fs.writeFileSync(
    path.join(args.progress, 'mal-unmapped.json'),
    JSON.stringify({ count: unmappedMalRows.length, rows: unmappedMalRows }, null, 2)
  )

  console.log('')
  console.log(`Wrote ${entries.length} AniList entries → ${args.out}`)
  console.log(`  members: ${payload.membersRange?.top?.toLocaleString?.() ?? '?'} (rank 1) … ${payload.membersRange?.bottom?.toLocaleString?.() ?? '?'} (rank ${entries.length})`)
  console.log(`  formats: ${Object.entries(byType).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join(' ')}`)
  console.log(`  unmapped MAL ids: ${unmapped.length} → ${path.join(args.progress, 'mal-unmapped.json')}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
