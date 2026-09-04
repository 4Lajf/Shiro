/**
 * Export a MyAnimeList user's full anime list into the library-search-audit JSON shape.
 *
 * Flow: MAL load.json → ani.zip mal_id→anilist_id → AniList Media batch → library-*.json
 * (Jikan's user animelist is unreliable; MAL's public load.json is what we use.)
 *
 * Usage (from repo root):
 *   node --import ./.local/scripts/shiru-node-hooks.mjs ./.local/scripts/export-mal-user.mjs --user Goge
 *   node --import ./.local/scripts/shiru-node-hooks.mjs ./.local/scripts/export-mal-user.mjs --user Goge --out .local/downloads/goge-coverage/library-all.json
 *
 * Auth for AniList enrichment: AL_TOKEN / ANILIST_TOKEN env, or downloads/library-search-audit/.al-token
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const DEFAULT_PROGRESS = path.join(ROOT, 'downloads', 'library-search-audit')
const ANIZIP = 'https://api.ani.zip'
const UA = 'Shiru-MAL-Export/1.0'
// Must match the certified audit's schema gate: every target needs a frozen release status
// and typed relation nodes, so source material cannot masquerade as an anime sibling.
const LIBRARY_SCHEMA_VERSION = 'audit-library-v4-certified-mal-universe'
const ANILIST_RELEASE_STATUSES = new Set(['FINISHED', 'RELEASING', 'NOT_YET_RELEASED', 'CANCELLED', 'HIATUS'])
// A user-list corpus has no popularity rank to serve as an external denominator. Preserve a
// normalized, ordered ledger of the exact MAL inputs instead, so the certified runner can
// prove that each source row became exactly one AniList target or one explicit no-map.
const MAL_USER_LIST_VERSION = 'mal-user-list-v1'
const MAL_USER_LIST_SOURCE = 'myanimelist-load-json'
const ANIZIP_RESOLUTION_VERSION = 1
const CERTIFIED_LIST_STATUSES = new Set(['CURRENT', 'REPEATING', 'PAUSED', 'COMPLETED', 'PLANNING', 'DROPPED'])

function parseArgs (argv) {
  const out = {
    user: '',
    out: '',
    progress: '',
    /** Skip AniList GraphQL enrichment (ani.zip titles only — thinner, no rate-limit). */
    thin: false,
    selftest: false
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--user') out.user = String(argv[++i] || '').trim()
    else if (a === '--out') out.out = path.resolve(argv[++i] || '')
    else if (a === '--progress') out.progress = path.resolve(argv[++i] || '')
    else if (a === '--thin') out.thin = true
    else if (a === '--selftest') out.selftest = true
  }
  if (out.selftest) return out
  if (!out.user) throw new Error('Required: --user <malUsername>')
  if (!out.progress) out.progress = path.join(ROOT, 'downloads', `${out.user.toLowerCase()}-coverage`)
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
    const res = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': UA, ...headers }
    })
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
    return res.json()
  }
}

async function alGraphql (token, query, variables = {}, { retries = 8 } = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: token.startsWith('Bearer ') ? token : token
      },
      body: JSON.stringify({ query, variables })
    })
    let json = null
    try { json = await res.json() } catch { json = null }
    const errMsg = json?.errors?.map((e) => e.message).join('; ') || ''
    const rateLimited = res.status === 429 || /too many requests/i.test(errMsg)
    if (rateLimited && attempt < retries) {
      const wait = Math.min(90_000, 2500 * (2 ** attempt))
      console.warn(`  AniList rate-limited — sleep ${Math.round(wait / 1000)}s (attempt ${attempt + 1}/${retries})`)
      await sleep(wait)
      continue
    }
    if (!res.ok || json?.errors?.length) {
      throw new Error(`AniList GraphQL failed: ${errMsg || res.status}`)
    }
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
relations { edges { relationType(version:2) node { id type format episodes seasonYear startDate { year month day } title { romaji english native userPreferred } synonyms } } }
`

/**
 * MAL public list JSON (status=7 = all). Returns ~300 rows per offset page.
 * Shape: { anime_id, status, num_watched_episodes, anime_title, anime_media_type_string, ... }
 */
async function fetchMalList (username) {
  /** @type {any[]} */
  const rows = []
  let offset = 0
  for (;;) {
    const url =
      `https://myanimelist.net/animelist/${encodeURIComponent(username)}/load.json` +
      `?status=7&offset=${offset}`
    const data = await fetchJson(url)
    // An HTTP-200 HTML/challenge/error object must never look like an exhausted final page:
    // that would publish a quietly truncated full library with a believable schema.
    if (!Array.isArray(data)) throw new Error(`MAL load.json returned a non-array page at offset ${offset}`)
    if (!data.length) break
    for (const row of data) rows.push(row)
    console.log(`  MAL load.json offset=${offset} · +${data.length} · total=${rows.length}`)
    if (data.length < 300) break
    offset += 300
    await sleep(400)
  }
  return rows
}

function parseAniZipMapping (malId, json) {
  const normalizedMalId = Number(malId)
  if (!Number.isSafeInteger(normalizedMalId) || normalizedMalId <= 0) {
    throw new Error(`Invalid MAL identity for ani.zip lookup: ${String(malId)}`)
  }
  const mappings = json?.mappings
  if (!mappings || typeof mappings !== 'object' || Array.isArray(mappings)) {
    throw new Error(`ani.zip returned malformed mappings for MAL ${normalizedMalId}`)
  }
  // A missing/null bridge is a real, named unmapped outcome. A present but malformed bridge
  // is not: treating it as absent would silently drop a target from a full export.
  if (mappings.anilist_id == null) return null
  const anilistId = Number(mappings.anilist_id)
  if (!Number.isSafeInteger(anilistId) || anilistId <= 0) {
    throw new Error(`ani.zip returned invalid AniList identity for MAL ${normalizedMalId}`)
  }
  return { anilistId, mappings: json }
}

async function malToAnilist (malId) {
  const response = await fetchJson(`${ANIZIP}/mappings?mal_id=${malId}`, { retries: 4 })
  return anizipResolutionRecord(malId, response)
}

/**
 * Keep the complete successful ani.zip response for both outcomes.  In particular, an
 * absent bridge is evidence only when its exact response is hash-pinned; a timeout or a
 * malformed bridge must still abort a full export rather than become an attractive zero.
 */
function anizipResolutionRecord (malId, response) {
  const normalizedMalId = Number(malId)
  const parsed = parseAniZipMapping(normalizedMalId, response)
  const anilistId = parsed?.anilistId ?? null
  return {
    version: ANIZIP_RESOLUTION_VERSION,
    endpoint: `${ANIZIP}/mappings?mal_id=${normalizedMalId}`,
    malId: normalizedMalId,
    outcome: anilistId == null ? 'unmapped' : 'mapped',
    anilistId,
    reason: anilistId == null ? 'ani_zip_no_valid_anilist_id' : null,
    responseSha256: crypto.createHash('sha256').update(JSON.stringify(response)).digest('hex'),
    response
  }
}

function validAnizipResolutionRecord (record, malId) {
  const normalizedMalId = Number(malId)
  let responseText = null
  try { responseText = JSON.stringify(record?.response) } catch {}
  if (
    record?.version !== ANIZIP_RESOLUTION_VERSION ||
    Number(record?.malId) !== normalizedMalId ||
    record?.endpoint !== `${ANIZIP}/mappings?mal_id=${normalizedMalId}` ||
    !['mapped', 'unmapped'].includes(record?.outcome) ||
    typeof responseText !== 'string' ||
    record?.responseSha256 !== crypto.createHash('sha256').update(responseText).digest('hex')
  ) return false
  const rawAnilistId = record?.response?.mappings?.anilist_id
  const mappedId = Number(rawAnilistId)
  if (record.outcome === 'mapped') {
    return Number.isSafeInteger(mappedId) && mappedId > 0 && Number(record.anilistId) === mappedId && record.reason == null
  }
  // parseAniZipMapping rejects invalid present values. Only null/absent is an affirmative
  // no-map response, and not an accidentally coerced 0 or malformed value.
  return rawAnilistId == null && record.anilistId == null && record.reason === 'ani_zip_no_valid_anilist_id'
}

function exporterSelftest () {
  const valid = { mappings: { anilist_id: 101 } }
  assert.deepEqual(parseAniZipMapping(42, valid), { anilistId: 101, mappings: valid })
  assert.equal(parseAniZipMapping(42, { mappings: {} }), null)
  assert.equal(parseAniZipMapping(42, { mappings: { anilist_id: null } }), null)
  for (const malformed of [null, {}, { mappings: null }, { mappings: [] }, { mappings: { anilist_id: 0 } }, { mappings: { anilist_id: 12.5 } }]) {
    assert.throws(() => parseAniZipMapping(42, malformed))
  }
  assert.throws(() => parseAniZipMapping(42.5, valid))
  const mappedRecord = anizipResolutionRecord(42, valid)
  assert.equal(mappedRecord.outcome, 'mapped')
  assert.equal(validAnizipResolutionRecord(mappedRecord, 42), true)
  const noMap = { mappings: {} }
  const noMapRecord = anizipResolutionRecord(43, noMap)
  assert.equal(noMapRecord.outcome, 'unmapped')
  assert.equal(noMapRecord.reason, 'ani_zip_no_valid_anilist_id')
  assert.equal(validAnizipResolutionRecord(noMapRecord, 43), true)
  const forgedNoMap = JSON.parse(JSON.stringify(noMapRecord))
  forgedNoMap.response.mappings.anilist_id = 999
  forgedNoMap.responseSha256 = crypto.createHash('sha256').update(JSON.stringify(forgedNoMap.response)).digest('hex')
  assert.equal(validAnizipResolutionRecord(forgedNoMap, 43), false)
  console.log('MAL user exporter self-test: strict ani.zip identity and no-map evidence parsing passed')
}

async function fetchAniListBatch (token, ids) {
  /** @type {Map<number, any>} */
  const byId = new Map()
  const chunk = 50
  for (let i = 0; i < ids.length; i += chunk) {
    const slice = ids.slice(i, i + chunk)
    const res = await alGraphql(token, `
      query ($ids: [Int]) {
        Page(page: 1, perPage: 50) {
          media(id_in: $ids, type: ANIME) { ${MEDIA_FIELDS} }
        }
      }
    `, { ids: slice })
    const allowed = new Set(slice.map(Number))
    const media = res.data?.Page?.media || []
    if (!media.every((m) => hasCompleteAniListMedia(m))) {
      throw new Error(`AniList full-metadata batch ${Math.floor(i / chunk) + 1} returned incomplete strict fields.`)
    }
    for (const m of media) {
      const id = Number(m?.id)
      if (!allowed.has(id)) {
        throw new Error(`AniList full-metadata batch returned unexpected AniList id ${String(m?.id)}`)
      }
      if (byId.has(id)) {
        throw new Error(`AniList full-metadata batches repeated AniList id ${id}`)
      }
      byId.set(id, m)
    }
    console.log(`  AniList batch ${Math.floor(i / chunk) + 1}/${Math.ceil(ids.length / chunk)} · unique=${byId.size}`)
    if (i + chunk < ids.length) await sleep(700)
  }
  return byId
}

/** MAL load.json numeric status → AniList list status. */
function malStatusToAl (status, { strict = false } = {}) {
  const n = Number(status)
  if (n === 1) return 'CURRENT'
  if (n === 2) return 'COMPLETED'
  if (n === 3) return 'PAUSED'
  if (n === 4) return 'DROPPED'
  if (n === 6) return 'PLANNING'
  const s = String(status || '').toLowerCase()
  if (s === 'watching') return 'CURRENT'
  if (s === 'completed') return 'COMPLETED'
  if (s === 'on_hold') return 'PAUSED'
  if (s === 'dropped') return 'DROPPED'
  if (s === 'plan_to_watch') return 'PLANNING'
  if (strict) return null
  return 'PLANNING'
}

function canonicalMALUserSourceRow (malId, listStatus, progress, sourceIndex) {
  const id = Number(malId)
  const watched = Number(progress)
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error(`Invalid MAL identity in source row ${sourceIndex}`)
  if (!CERTIFIED_LIST_STATUSES.has(String(listStatus || '').toUpperCase())) {
    throw new Error(`Invalid MAL list status in source row ${sourceIndex}`)
  }
  if (!Number.isSafeInteger(watched) || watched < 0) {
    throw new Error(`Invalid MAL watched-episode progress in source row ${sourceIndex}`)
  }
  return {
    sourceIndex,
    malId: id,
    listStatus: String(listStatus).toUpperCase(),
    progress: watched
  }
}

function entryFromAniWithEvidence (m, listStatus, progress, malId, malIdentityEvidence = null) {
  return {
    id: m.id,
    idMal: m.idMal ?? malId ?? null,
    format: m.format,
    mediaStatus: m.status || null,
    listStatus,
    progress: Number(progress) || 0,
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
    malIdentityEvidence
  }
}

/** A full exporter may only emit fields the strict runner can independently validate. */
function hasCompleteAniListMedia (m) {
  if (!Number.isSafeInteger(Number(m?.id)) || Number(m.id) <= 0) return false
  if (!ANILIST_RELEASE_STATUSES.has(String(m?.status || '').toUpperCase())) return false
  if (!m?.title || !Array.isArray(m?.relations?.edges)) return false
  return m.relations.edges.every((edge) => {
    const node = edge?.node
    if (node?.id == null) return true
    return Number.isSafeInteger(Number(node.id)) && Number(node.id) > 0 && !!String(node?.type || '').trim()
  })
}

function malIdentityEvidence (row, media) {
  const malId = Number(row?.malId)
  const anilistId = Number(media?.id)
  const mappedId = Number(row?.mappings?.mappings?.anilist_id)
  if (!Number.isSafeInteger(malId) || malId <= 0 || !Number.isSafeInteger(anilistId) || anilistId <= 0 || mappedId !== anilistId) {
    throw new Error(`MAL identity bridge invalid for MAL ${String(row?.malId || 'unknown')}`)
  }
  const response = row.mappings
  return {
    version: 'ani-zip-mapping-v1',
    endpoint: `${ANIZIP}/mappings?mal_id=${malId}`,
    malId,
    anilistId,
    responseSha256: crypto.createHash('sha256').update(JSON.stringify(response)).digest('hex'),
    response
  }
}

function entryFromMappings (anilistId, mappings, listStatus, progress, malId) {
  const titles = mappings?.titles || {}
  const title = {
    romaji: titles['x-jat'] || titles.en || String(anilistId),
    english: titles.en || '',
    native: titles.ja || '',
    userPreferred: titles.en || titles['x-jat'] || String(anilistId)
  }
  return {
    id: anilistId,
    idMal: malId,
    format: String(mappings?.mappings?.type || 'TV').toUpperCase(),
    mediaStatus: null,
    listStatus,
    progress: Number(progress) || 0,
    episodes: Number(mappings?.episodeCount) || null,
    duration: null,
    trailer: null,
    title,
    synonyms: [],
    isAdult: false,
    genres: [],
    coverImage: null,
    nextAiringEpisode: null,
    seasonYear: null,
    startDate: null,
    endDate: null,
    relations: null
  }
}

async function main () {
  const args = parseArgs(process.argv.slice(2))
  if (args.selftest) {
    exporterSelftest()
    return
  }
  fs.mkdirSync(args.progress, { recursive: true })
  console.log(`MAL user ${args.user} → ${args.out}`)

  const rows = await fetchMalList(args.user)
  console.log(`Fetched ${rows.length} MAL list rows`)

  /** @type {Array<{ sourceIndex: number, malId: number, listStatus: string, progress: number }>} */
  const sourceRows = []
  /** @type {Map<number, { malId: number, listStatus: string, progress: number, sourceRow: any, anilistId: number|null, mappings: any, anizipResolution: any }>} */
  const mapped = new Map()
  const seenMalIds = new Set()
  /** `--thin` may surface transport failures, but must not label them affirmative no-maps. */
  const unresolvedRows = []
  let unmapped = 0
  let i = 0
  for (const row of rows) {
    i++
    const malId = Number(row?.anime_id ?? row?.node?.mal_id ?? row?.mal_id ?? row?.anime?.mal_id)
    if (!Number.isSafeInteger(malId) || malId <= 0) {
      if (!args.thin) throw new Error(`MAL load.json row ${i} has no valid integer anime identity; aborting full export.`)
      console.warn(`  malformed MAL row ${i}; skipped from thin unverified export`)
      continue
    }
    if (seenMalIds.has(malId)) {
      if (!args.thin) throw new Error(`MAL load.json repeated anime identity ${malId}; aborting full export rather than silently merge list state.`)
      continue
    }
    seenMalIds.add(malId)
    const listStatus = malStatusToAl(
      row?.status ?? row?.list_status?.status ?? row?.watching_status,
      { strict: !args.thin }
    )
    if (!listStatus) {
      throw new Error(`MAL load.json row ${i} has an unrecognized list status; aborting full export rather than relabel it as PLANNING.`)
    }
    const rawProgress = row?.num_watched_episodes ?? row?.list_status?.num_episodes_watched ?? row?.watched_episodes ?? 0
    const numericProgress = Number(rawProgress)
    if ((!Number.isSafeInteger(numericProgress) || numericProgress < 0) && !args.thin) {
      throw new Error(`MAL load.json row ${i} has invalid watched-episode progress; aborting full export.`)
    }
    const progress = Number.isSafeInteger(numericProgress) && numericProgress >= 0 ? numericProgress : 0
    const sourceRow = canonicalMALUserSourceRow(malId, listStatus, progress, i)
    sourceRows.push(sourceRow)
    try {
      const resolution = await malToAnilist(malId)
      if (resolution.outcome === 'unmapped') {
        unmapped++
        mapped.set(malId, {
          malId,
          listStatus,
          progress,
          sourceRow,
          anilistId: null,
          mappings: resolution.response,
          anizipResolution: resolution
        })
      } else {
        mapped.set(malId, {
          malId,
          listStatus,
          progress,
          sourceRow,
          anilistId: resolution.anilistId,
          mappings: resolution.response,
          anizipResolution: resolution
        })
      }
    } catch (e) {
      // A purportedly certifiable full export may not convert a transient resolver failure
      // into a missing target, because that silently changes the denominator and provenance.
      if (!args.thin) {
        throw new Error(`ani.zip resolver transport failed for MAL ${malId}; aborting full export rather than mark it unmapped: ${e?.message || e}`)
      }
      console.warn(`  ani.zip fail mal=${malId}: ${e?.message || e}`)
      unresolvedRows.push({
        ...sourceRow,
        reason: 'ani_zip_resolver_error',
        error: String(e?.message || e).slice(0, 500)
      })
    }
    if (i % 25 === 0) {
      console.log(
        `  ani.zip ${i}/${rows.length} · mapped=${[...mapped.values()].filter((x) => x.anilistId).length}` +
        ` unmapped=${unmapped}${unresolvedRows.length ? ` unresolved=${unresolvedRows.length}` : ''}`
      )
    }
    await sleep(120)
  }

  const withAl = [...mapped.values()].filter((x) => x.anilistId)
  const anilistIds = [...new Set(withAl.map((x) => x.anilistId))]
  console.log(
    `ani.zip mapped ${anilistIds.length}/${mapped.size} (unmapped ${unmapped}` +
    `${unresolvedRows.length ? `, unresolved ${unresolvedRows.length}` : ''})`
  )

  /** @type {Map<number, any>} */
  let mediaById = new Map()
  if (!args.thin) {
    const token = readToken()
    mediaById = await fetchAniListBatch(token, anilistIds)
    const missingMetadata = anilistIds.filter((id) => !mediaById.has(id))
    if (missingMetadata.length) {
      throw new Error(
        `AniList did not return complete metadata for ${missingMetadata.length} ani.zip-mapped ids ` +
        `(${missingMetadata.slice(0, 12).join(', ')}${missingMetadata.length > 12 ? ', …' : ''}); retry full export.`
      )
    }
  }

  /** @type {Map<number, any>} */
  const byId = new Map()
  const statusOrder = ['CURRENT', 'REPEATING', 'PAUSED', 'COMPLETED', 'PLANNING', 'DROPPED']
  for (const row of withAl) {
    const id = row.anilistId
    if (byId.has(id)) {
      if (!args.thin) {
        throw new Error(`MAL-to-AniList identity collision: MAL ${row.malId} and MAL ${byId.get(id).idMal} both resolve to AniList ${id}`)
      }
      continue
    }
    const m = mediaById.get(id)
    let entry
    if (args.thin) {
      entry = entryFromMappings(id, row.mappings, row.listStatus, row.progress, row.malId)
    } else {
      if (!m || !hasCompleteAniListMedia(m)) {
        throw new Error(`AniList full metadata missing or incomplete for MAL ${row.malId} / AniList ${id}`)
      }
      const reportedMalId = m.idMal == null ? null : Number(m.idMal)
      if (reportedMalId != null && reportedMalId !== Number(row.malId)) {
        throw new Error(`AniList/MAL identity mismatch for AniList ${id}: expected MAL ${row.malId}, got ${String(m.idMal)}`)
      }
      entry = entryFromAniWithEvidence(
        m,
        row.listStatus,
        row.progress,
        row.malId,
        reportedMalId == null ? malIdentityEvidence(row, m) : null
      )
    }
    byId.set(id, entry)
  }

  const entries = [...byId.values()]
  entries.sort((a, b) => {
    const ai = statusOrder.indexOf(a.listStatus)
    const bi = statusOrder.indexOf(b.listStatus)
    if (ai !== bi) return ai - bi
    const ta = a.title?.romaji || a.title?.english || ''
    const tb = b.title?.romaji || b.title?.english || ''
    return ta.localeCompare(tb)
  })

  const unmappedMalRows = [...mapped.values()]
    .filter((row) => row.anilistId == null)
    .map((row) => ({
      ...row.sourceRow,
      // The raw successful no-map response is part of the corpus, not a merely cosmetic
      // sidecar. The strict preflight re-hashes and validates this exact record.
      anizipResolution: row.anizipResolution
    }))
  if (!args.thin && (
    sourceRows.length !== rows.length ||
    mapped.size !== sourceRows.length ||
    unresolvedRows.length !== 0 ||
    entries.length + unmappedMalRows.length !== sourceRows.length ||
    entries.length !== anilistIds.length
  )) {
    throw new Error('Refusing to publish a non-exhaustive MAL user-list partition; retry the full export.')
  }

  const payload = {
    // `--thin` deliberately skips AniList facts for discovery work. Do not label that
    // convenient-but-incomplete export as a certificate-eligible corpus.
    schemaVersion: args.thin ? 'audit-library-thin-unverified-v1' : LIBRARY_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    viewer: { malUsername: args.user, source: 'myanimelist+anizip+anilist' },
    seedId: null,
    statuses: statusOrder,
    format: 'ALL',
    count: entries.length,
    malRows: sourceRows.length,
    malUnique: sourceRows.length,
    anilistMapped: anilistIds.length,
    unmappedMalIds: unmappedMalRows.map((row) => row.malId),
    // Even a non-top user list is a denominator: freeze its normalized input ledger so a
    // later run cannot quietly omit a title that did not bridge to AniList.
    ...(args.thin ? {} : {
      malUserList: {
        version: MAL_USER_LIST_VERSION,
        source: MAL_USER_LIST_SOURCE,
        sourceRowsSha256: crypto.createHash('sha256').update(JSON.stringify(sourceRows)).digest('hex'),
        sourceRows
      }
    }),
    unmappedMalRows,
    ...(unresolvedRows.length ? { unresolvedMalRows: unresolvedRows } : {}),
    entries
  }
  fs.mkdirSync(path.dirname(args.out), { recursive: true })
  fs.writeFileSync(args.out, JSON.stringify(payload, null, 2))
  fs.writeFileSync(
    path.join(args.progress, 'mal-unmapped.json'),
    JSON.stringify({ count: unmappedMalRows.length, rows: unmappedMalRows }, null, 2)
  )
  if (unresolvedRows.length) {
    fs.writeFileSync(
      path.join(args.progress, 'mal-unresolved.json'),
      JSON.stringify({ count: unresolvedRows.length, rows: unresolvedRows }, null, 2)
    )
  }
  console.log(`Wrote ${entries.length} AniList entries → ${args.out}`)
  console.log(`Unmapped MAL ids: ${payload.unmappedMalIds.length} → ${path.join(args.progress, 'mal-unmapped.json')}`)
  if (unresolvedRows.length) {
    console.log(`Unresolved ani.zip MAL ids: ${unresolvedRows.length} → ${path.join(args.progress, 'mal-unresolved.json')}`)
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
