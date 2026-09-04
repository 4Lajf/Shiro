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
 *   … --refresh                     re-crawl instead of reusing the cached pages
 *   … --source mal                 direct MAL only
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
const MAL_RANKING_CACHE_VERSION = 3
const MAL_RANKING_ORDER = 'mal_page_order_first_seen_unique'
const ANIZIP_FALLBACK_CACHE_VERSION = 1
const MAL_PAGE_SIZE = 50
const DEDUP_BUDGET_EXIT_CODE = 4
// A moving page boundary can repeat a handful of IDs. We look beyond the nominal cutoff only
// enough to replace those repeats; otherwise a bad source could silently turn "top 10k" into an
// arbitrary deep crawl. Ten percent is deliberately generous for the observed boundary drift.
const MAL_DEDUP_OVERFETCH_RANKS = (limit) => Math.max(MAL_PAGE_SIZE, Math.ceil(limit * 0.1))

function parseArgs (argv) {
  const out = { limit: 10_000, progress: '', out: '', refresh: false, source: 'mal', selftest: false }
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
    else if (a === '--source') out.source = String(argv[++i] || 'mal').toLowerCase()
    else if (a === '--selftest') out.selftest = true
  }
  if (out.source !== 'mal') {
    throw new Error('--source must be mal (the top benchmark uses direct MyAnimeList only)')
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

async function fetchJson (url, { retries = 8, headers = {}, notFoundReceipt = null } = {}) {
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
    if (res.status === 404 && typeof notFoundReceipt === 'function') {
      return notFoundReceipt(await res.text())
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
    const malId = Number(row?.malId)
    const members = Number(row?.members)
    if (!Number.isSafeInteger(malId) || malId <= 0 || Number(row?.rawRank) !== i + 1 ||
        !Number.isFinite(members) || members <= 0 || !String(row?.title || '').trim() || !String(row?.type || '').trim()) return false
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
  if (!Array.isArray(rows) || rows.length > limit) return false
  const selection = firstSeenSelection(rawRows, limit)
  return sameRows(rows, selection.rows)
}

function validCompactTopRows (rows) {
  if (!Array.isArray(rows)) return false
  const ids = new Set()
  let priorRawRank = 0
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index]
    const malId = Number(row?.malId)
    const members = Number(row?.members)
    const rawRank = Number(row?.rawRank)
    if (!Number.isSafeInteger(malId) || malId <= 0 || ids.has(malId) || Number(row?.rank) !== index + 1 ||
        !Number.isSafeInteger(rawRank) || rawRank <= priorRawRank || rawRank < index + 1 ||
        !Number.isFinite(members) || members <= 0 || !String(row?.title || '').trim() || !String(row?.type || '').trim()) return false
    ids.add(malId)
    priorRawRank = rawRank
  }
  return true
}

function readTopCache (file, args) {
  try {
    const cached = JSON.parse(fs.readFileSync(file, 'utf8'))
    const rawFetchedThrough = Number(cached?.rawFetchedThrough)
    const rawRows = cached?.rawSourceRows
    const rows = cached?.sourceRows
    const selection = firstSeenSelection(rawRows, args.limit)
    const complete = selection.rows.length === args.limit
    if (
      cached?.version !== MAL_RANKING_CACHE_VERSION ||
      cached?.ordering !== MAL_RANKING_ORDER ||
      cached?.sourcePolicy !== 'mal' ||
      cached?.actualSource !== 'mal' ||
      Number(cached?.limit) !== args.limit ||
      Number(cached?.rawFetchCeiling) !== rawFetchCeiling(args.limit) ||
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
    const text = info.replace(/<[^>]+>/g, '|').replace(/\s+/g, ' ').trim()
    const membersText = (text.match(/([\d,]+)\s*members/i) || [])[1]
    const members = Number(String(membersText || '').replace(/,/g, ''))
    const title = decodeEntities((tr.match(/anime_ranking_h3"><a[^>]*>([^<]+)<\/a>/) || [])[1] || '')
    const type = (text.match(/^\|?\s*([A-Za-z]+)/) || [])[1] || ''
    if (!Number.isSafeInteger(malId) || malId <= 0 || !Number.isFinite(members) || members <= 0 || !title || !type || byRank.has(rank)) {
      throw new Error(`MAL page ${offset} has malformed or duplicate ranking row ${rank || '?'}`)
    }
    byRank.set(rank, { malId, rawRank: rank, members, title, type })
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

/**
 * An `idMal_in` response is a convenience lookup, not an authority to pick one of two
 * candidates.  Preserve only a unique, complete response for each requested MAL id.
 * An absent id is an ordinary miss; an ambiguous or incomplete id is deliberately left
 * unresolved so the pinned ani.zip bridge plus an exact AniList-id fetch can verify it.
 * A response that cannot be tied to this request is still a protocol failure.
 */
function usableAniListByMalMedia (media, ids) {
  if (!Array.isArray(media)) return null
  const requested = [...new Set(ids.map(Number))]
  const allowed = new Set(requested)
  /** @type {Map<number, any[]>} */
  const candidatesByMal = new Map()
  for (const entry of media) {
    const malId = Number(entry?.idMal)
    if (!Number.isSafeInteger(malId) || malId <= 0 || !allowed.has(malId)) return null
    const candidates = candidatesByMal.get(malId) || []
    candidates.push(entry)
    candidatesByMal.set(malId, candidates)
  }
  const usable = []
  const rerouteMalIds = []
  for (const malId of requested) {
    const candidates = candidatesByMal.get(malId) || []
    if (!candidates.length) continue
    if (candidates.length !== 1 || !hasCompleteAniListMedia(candidates[0])) {
      rerouteMalIds.push(malId)
      continue
    }
    usable.push(candidates[0])
  }
  return { media: usable, rerouteMalIds }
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
      const normalized = usableAniListByMalMedia(res.data?.Page?.media || [], slice)
      if (!normalized) {
        throw new Error(`AniList batch ${n}/${batches} returned out-of-request or identity-less media; retry export.`)
      }
      media = normalized.media
      if (normalized.rerouteMalIds.length) {
        const sample = normalized.rerouteMalIds.slice(0, 8).join(', ')
        console.warn(`  AniList batch ${n}/${batches} returned ambiguous or incomplete metadata for MAL ${sample}${normalized.rerouteMalIds.length > 8 ? ', …' : ''}; routing only those IDs through ani.zip.`)
      }
      if (!validAniListBatchMedia(media, slice, cacheOptions)) {
        throw new Error(`AniList batch ${n}/${batches} produced invalid normalized metadata; retry export.`)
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
    // Any fallback mapping carries the exact ani.zip response which bridged this MAL row to
    // its immutable AniList id. This remains useful even when the exact AniList record also
    // publishes idMal: it records the explicit fallback identity path.
    malIdentityEvidence,
    // Kept so a coverage report can bucket by popularity — a miss in the top 100 and a miss
    // at 9,800 are not the same result and should never average together silently.
    malRank: popularity.rank,
    malRawRank: popularity.rawRank,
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
function topMALUniverseIssues (top, entries, unmapped, fallbackUnmapped) {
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
    // A live AniList idMal_in response once returned two distinct records for MAL 24151
    // while omitting another requested id. Never choose either duplicate: preserve only
    // the non-ambiguous subset and let the normal pinned fallback resolve 24151.
    const ambiguousBatch = usableAniListByMalMedia([
      { ...media, id: 20_837, idMal: 24_151 },
      { ...media, id: 20_900, idMal: 24_151 }
    ], [24_151, 60_636])
    assert.deepEqual(ambiguousBatch?.media, [])
    assert.deepEqual(ambiguousBatch?.rerouteMalIds, [24_151])
    const uniqueBatch = usableAniListByMalMedia([{ ...media, id: 185_874, idMal: 60_636 }], [24_151, 60_636])
    assert.deepEqual(uniqueBatch?.media, [{ ...media, id: 185_874, idMal: 60_636 }])
    assert.deepEqual(uniqueBatch?.rerouteMalIds, [])
    assert.equal(usableAniListByMalMedia([{ ...media, idMal: 999 }], [24_151, 60_636]), null)

    const rawRows = Array.from({ length: MAL_PAGE_SIZE }, (_, index) => {
      const rawRank = index + 1
      // A repeated ID at a moving page boundary remains in the raw receipt.  The compact
      // benchmark list must retain rank 1 and skip only the later occurrence at raw rank 2.
      const malId = rawRank === 2 ? 1_001 : 1_000 + rawRank
      return { malId, rawRank, members: 10_000 - rawRank, title: `Raw fixture ${rawRank}`, type: 'TV' }
    })
    assert.equal(validRawTopRows(rawRows, MAL_PAGE_SIZE), true)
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
    savedRanking.sourceRows[1].rawRank = 2
    fs.writeFileSync(rankingFile, JSON.stringify(savedRanking))
    assert.equal(readTopCache(rankingFile, rankingArgs), null, 'a cache cannot rewrite the first-seen projection')

    const malRow = (rankTag, rawRank, malId) => `<tr class="ranking-list">
      <${rankTag} class="lightLink top-anime-rank-text">${rawRank}</${rankTag}>
      <a href="https://myanimelist.net/anime/${malId}/Fixture-${rawRank}"></a>
      <div class="detail"><div class="di-ib clearfix"><h3 class="fl-l fs14 fw-b anime_ranking_h3"><a href="#">Fixture ${rawRank}</a></h3></div><br>
      <div class="information di-ib mt4">TV (1 eps)<br>Jan 2000<br>${(10_000 - rawRank).toLocaleString('en-US')} members</div></div>
    </tr>`
    const malPage = (rankTag) => Array.from({ length: MAL_PAGE_SIZE }, (_, index) => {
      const rawRank = index + 1
      return malRow(rankTag, rawRank, rawRank === 2 ? 2_001 : 2_000 + rawRank)
    }).join('\n')
    for (const rankTag of ['i', 'span']) {
      const parsed = parseMalTopPage(malPage(rankTag), { offset: 0, pageSize: MAL_PAGE_SIZE }).rows
      assert.equal(parsed.length, MAL_PAGE_SIZE, `MAL ${rankTag} markup parses a full raw page`)
      assert.deepEqual(parsed.slice(0, 2).map((row) => ({ malId: row.malId, rawRank: row.rawRank })), [
        { malId: 2_001, rawRank: 1 },
        { malId: 2_001, rawRank: 2 }
      ], `MAL ${rankTag} parser permits repeated IDs at continuous raw ranks`)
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
    const anizipDir = path.join(dir, 'ani.zip')
    writeCachedAnizipResolution(anizipDir, unmappedEvidence)
    assert.deepEqual(readCachedAnizipResolution(anizipDir, 303), unmappedEvidence)
    const sourceRows = [
      { malId: 202, rank: 1, rawRank: 1, members: 1_000, title: 'Fixture', type: 'TV' },
      { malId: 303, rank: 2, rawRank: 4, members: 900, title: 'Explicitly unmapped', type: 'OVA' }
    ]
    const mappedEntry = entryFromAni(media, sourceRows[0])
    assert.equal(mappedEntry.malRawRank, 1)
    assert.deepEqual(topMALUniverseIssues(sourceRows, [mappedEntry], [sourceRows[1]], new Map([[303, unmappedEvidence]])), [])
    assert.ok(topMALUniverseIssues(sourceRows, [{ ...mappedEntry, malRawRank: 2 }], [sourceRows[1]], new Map([[303, unmappedEvidence]])).includes('entry_source_partition_invalid:101'))
    assert.ok(topMALUniverseIssues(sourceRows, [mappedEntry], [{ ...sourceRows[1], rawRank: 3 }], new Map([[303, unmappedEvidence]])).includes('unmapped_source_partition_invalid:303'))
    assert.ok(topMALUniverseIssues(sourceRows, [mappedEntry], [], new Map()).includes('source_universe_not_exhaustively_partitioned'))
    assert.throws(() => parseArgs(['--limit', '1.5']))
    assert.equal(parseArgs(['--source', 'mal']).source, 'mal')
    assert.throws(() => parseArgs(['--source', 'auto']))
    assert.throws(() => parseArgs(['--source', 'jikan']))
    assert.throws(() => parseArgs(['--source', 'not-a-source']))
    console.log('MAL top exporter self-test: direct source, first-seen dedup, cache, batch, and fallback identity guards passed')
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

  /** @type {Array<{ malId: number, rank: number, rawRank: number, members: number, title: string, type: string }>} */
  let top = []
  /** @type {Array<{ malId: number, rawRank: number, members: number, title: string, type: string }>} */
  let rawSourceRows = []
  let selection = firstSeenSelection(rawSourceRows, args.limit)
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
  if (!args.refresh && fs.existsSync(cachePath)) {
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
    const malIdentityEvidence = fallbackMalIdentityEvidence(hit, row, media)
    addUniqueEntry(entryFromAni(media, row, { malIdentityEvidence }), row, 'ani_zip_then_anilist_id')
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
  const universeIssues = topMALUniverseIssues(top, entries, unmapped, fallbackUnmapped)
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
    viewer: { source: 'mal-top-members+anilist+anizip', orderedBy: 'MAL page order; first MAL ID occurrence wins' },
    seedId: null,
    statuses: ['PLANNING'],
    format: 'ALL',
    limit: args.limit,
    count: entries.length,
    malRows: top.length,
    malRanking: {
      version: 'mal-top-members-v3-first-seen-unique',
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
