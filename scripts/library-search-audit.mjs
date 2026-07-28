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
 *   node --import ./scripts/register-anitomyscript.mjs --experimental-default-type=module scripts/library-search-audit.mjs --export
 *   node --import ./scripts/register-anitomyscript.mjs --experimental-default-type=module scripts/library-search-audit.mjs --probe-next
 *   node --import ./scripts/register-anitomyscript.mjs --experimental-default-type=module scripts/library-search-audit.mjs --probe-id 154745
 *   node --import ./scripts/register-anitomyscript.mjs --experimental-default-type=module scripts/library-search-audit.mjs --status
 *
 * Auth: AL_TOKEN / ANILIST_TOKEN env, or downloads/library-search-audit/.al-token
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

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
  releaseSeasonFromTitle
} = await import('../common/modules/seasonal/grab/titleNormalize.js')
const {
  buildCheapSearchQueries,
  buildExpandSearchQueries
} = await import('../common/modules/seasonal/grab/simpleSearchQueries.js')
const { absoluteFromMappings, seasonHintFromMappings } = await import('../common/modules/seasonal/grab/episodeMapping.js')
const { resolveReleaseToTarget } = await import('../common/modules/seasonal/grab/resolve.js')
const { acceptCandidate } = await import('../common/modules/seasonal/grab/filters.js')
const { parseReleaseTitle } = await import('../common/modules/anime/anitomyParse.js')
const { flattenUserLists } = await import('../common/modules/library/lists.js')

const ROOT = path.resolve(__dirname, '..')
const DEFAULT_PROGRESS = path.join(ROOT, 'downloads', 'library-search-audit')
const SEED_ID = 154745 // Kanojo Okarishimasu 3rd Season
const GAP_MS = 500
const BUDGET_MAX = 3
const EXPAND_MAX = 10
const KEY_GROUPS = ['Erai-raws', 'SubsPlease', 'HorribleSubs']
const UA = 'Shiru-Library-Search-Audit/1.0'

const DEFAULT_SETTINGS = {
  enabled: true,
  homeMode: 'seasonal',
  scheduleView: 'week',
  listStatuses: ['CURRENT'],
  groups: ['SubsPlease', 'Erai-raws', 'ASW'],
  trustedFirst: true,
  allowRemake: true,
  allowUntrustedDownloads: true,
  resolution: '1080',
  pollIntervalSec: 300,
  quietHours: null,
  autoGrab: true,
  perShow: {},
  blacklistGroups: []
}

function parseArgs (argv) {
  const out = {
    export: false,
    probeNext: false,
    probeId: null,
    probeBatch: 0,
    status: false,
    library: path.join(DEFAULT_PROGRESS, 'library-tv.json'),
    progress: DEFAULT_PROGRESS,
    dry: false
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--export') out.export = true
    else if (a === '--probe-next') out.probeNext = true
    else if (a === '--status') out.status = true
    else if (a === '--dry') out.dry = true
    else if (a === '--probe-id') out.probeId = Number(argv[++i])
    else if (a === '--probe-batch') out.probeBatch = Math.max(1, Number(argv[++i]) || 1)
    else if (a === '--library') out.library = path.resolve(argv[++i])
    else if (a === '--progress') out.progress = path.resolve(argv[++i])
  }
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
  throw new Error('No AL_TOKEN / ANILIST_TOKEN / .al-token found')
}

async function alGraphql (token, query, variables = {}) {
  const res = await fetch('https://graphql.anilist.co', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: token.startsWith('Bearer ') ? token : token
    },
    body: JSON.stringify({ query, variables })
  })
  const json = await res.json()
  if (json.errors?.length) {
    throw new Error(`AniList GraphQL: ${json.errors.map((e) => e.message).join('; ')}`)
  }
  return json
}

const MEDIA_FIELDS = `
id
idMal
title { romaji english native userPreferred }
synonyms
format
status
episodes
isAdult
genres
coverImage { extraLarge large medium }
mediaListEntry { progress status score updatedAt }
nextAiringEpisode { episode timeUntilAiring }
`

async function exportLibrary (token, outPath) {
  const viewer = await alGraphql(token, `query { Viewer { id name } }`)
  const userId = viewer.data.Viewer.id
  const name = viewer.data.Viewer.name
  console.log(`Viewer ${name} (${userId})`)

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
      if (media.format !== 'TV') continue
      if (byId.has(media.id)) continue
      const progress = Number(media.mediaListEntry?.progress) || 0
      const listStatus = media.mediaListEntry?.status || status
      byId.set(media.id, {
        id: media.id,
        idMal: media.idMal ?? null,
        format: media.format,
        listStatus,
        progress,
        episodes: media.episodes ?? null,
        title: media.title || {},
        synonyms: media.synonyms || [],
        isAdult: !!media.isAdult,
        genres: media.genres || [],
        coverImage: media.coverImage || null,
        nextAiringEpisode: media.nextAiringEpisode || null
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
    format: 'TV',
    count: entries.length,
    entries
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2))
  console.log(`Wrote ${entries.length} TV entries → ${outPath}`)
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

async function searchNyaa (query) {
  const q = String(query || '').trim()
  if (!q) return []
  const url = `https://nyaa.si/?page=rss&c=1_2&f=0&q=${encodeURIComponent(q)}`
  const res = await fetch(url, { headers: { 'User-Agent': UA } })
  if (!res.ok) throw new Error(`Nyaa HTTP ${res.status} for q=${q}`)
  const xml = await res.text()
  return parseNyaaRssXml(xml, { host: 'nyaa' })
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

function probeEpisode (entry) {
  const progress = Number(entry.progress) || 0
  const watching = entry.listStatus === 'CURRENT' || entry.listStatus === 'REPEATING'
  if (watching && progress >= 1) return progress + 1
  return 1
}

function resolveSeasonHint (media, mappings) {
  const fromMap = seasonHintFromMappings(mappings)
  if (fromMap) return fromMap
  const romaji = media?.title?.romaji || media?.title?.english || ''
  const { season } = stripSeasonWords(romaji)
  return season || null
}

function buildTarget (entry, mappings, episode, { expand = false } = {}) {
  const mappingTitles = titlesFromAniMappings(mappings)
  const { searchPriority, matchTitles } = collectTitleSources(entry, {}, { mappingTitles })
  const seasonHint = resolveSeasonHint(entry, mappings)
  const expanded = expandTitleVariants(matchTitles, {
    forSearch: searchPriority,
    seasonHint: seasonHint || undefined
  })
  let searchQueries = expanded.searchQueries
  if (expand) {
    // Over-budget: keep more stems (english/romaji/synonyms/season forms)
    const big = expandTitleVariants(matchTitles, {
      forSearch: searchPriority,
      seasonHint: seasonHint || undefined
    })
    // Re-expand without slice by collecting from each priority title individually
    /** @type {string[]} */
    const all = []
    const seen = new Set()
    for (const raw of searchPriority) {
      const one = expandTitleVariants([raw], {
        forSearch: [raw],
        seasonHint: seasonHint || undefined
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
      if (s > 1) {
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

  const absoluteEpisode = absoluteFromMappings(mappings, episode)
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
    absoluteEpisode: absoluteEpisode ?? undefined,
    seasonHint: seasonHint || undefined,
    displayTitle: entry.title?.romaji || entry.title?.english || String(entry.id),
    title: entry.title?.romaji || undefined,
    english: entry.title?.english || undefined,
    preferredGroup: undefined,
    resolution: '1080'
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

/**
 * Expand_group queries append the release group to the Nyaa string — production's
 * 4-query budget never does that. A KEY_GROUP that only appears via those tagged
 * queries (HorribleSubs drowned by a remake year on bare/dashed) is not a stem gap.
 * @param {any} item
 */
function isExpandGroupOnlyHit (item) {
  const roles = [...(item?._queryRoles || [])]
  return roles.length > 0 && roles.every((r) => r === 'expand_group')
}

async function runQueries (specs, { gapMs = GAP_MS, dry = false } = {}) {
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
      items = await searchNyaa(q)
    } catch (e) {
      console.warn(`  Nyaa fail q="${q}": ${e.message}`)
    }
    queryHits.push({ q, role, count: items.length })
    mergeByHash(all, items, role)
    if (i < specs.length - 1) await sleep(gapMs)
  }
  return { items: all, queryHits }
}

async function rankAccept (items, target, settings) {
  const hardSettings = {
    ...settings,
    groups: [],
    resolution: '',
    allowUntrustedDownloads: true,
    allowRemake: true
  }
  const hardTarget = { ...target, preferredGroup: undefined, resolution: '' }
  /** @type {Array<{ title: string, group: string, seadex: boolean, episode: number, trusted: boolean, seeders: number }>} */
  const accepted = []
  /** @type {Array<{ title: string, reason: string }>} */
  const rejects = []

  for (const item of items) {
    const parsed = await parseReleaseTitle(item.title)
    const resolved = await resolveReleaseToTarget(parsed, target, {
      seadex: !!item.seadex,
      host: item.host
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
    const verdict = acceptCandidate(item, parsedForFilter, hardTarget, hardSettings, {})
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
      trusted: !!item.trusted,
      seeders: item.seeders || 0
    })
  }
  return { accepted, rejects }
}

function groupsOf (accepted) {
  return [...new Set(accepted.map((a) => a.group).filter(Boolean))].sort((a, b) => a.localeCompare(b))
}

/**
 * Franchise head before ":" / dash-arc for season>1 sequels (audit coverage only).
 * @param {{ titles?: string[], searchQueries?: string[], title?: string, english?: string }} target
 */
function auditFranchiseHead (target) {
  const pool = [
    ...(target.titles || []),
    ...(target.searchQueries || []),
    target.title,
    target.english
  ].filter(Boolean)
  /** @type {string[]} */
  const heads = []
  for (const raw of pool) {
    const s = String(raw)
    if (stripSeasonWords(s).season) continue
    let head = ''
    if (/[:：]\s*\S/.test(s)) head = s.split(/[:：]/)[0].trim()
    else {
      const dash = s.match(/^(.+?)\s[-–—]\s*[A-Za-z][A-Za-z0-9']{2,15}[!?.…]*\s*$/)
      if (dash?.[1]) head = dash[1].trim()
    }
    if (!head) continue
    const body = stripSeasonWords(head).body || head
    if (isLatinSearchable(body) && foldAlnum(body).length >= 6) heads.push(body)
  }
  return heads[0] || ''
}

/**
 * Season>1 expand often accepts S1 "[HorribleSubs] Franchise - 01" via bare-head
 * queries. Those are not actionable KEY_GROUPS coverage for the sequel.
 * @param {string} title
 * @param {string} franchiseHead
 * @param {number} seasonHint
 */
function isFranchiseHeadOnlySequelNoise (title, franchiseHead, seasonHint) {
  if (!(Number(seasonHint) > 1) || !franchiseHead) return false
  const want = Number(seasonHint)
  const rs = releaseSeasonFromTitle(title)
  if (Number.isFinite(rs) && rs === want) return false
  const head = foldAlnum(franchiseHead)
  if (!head || head.length < 6) return false
  let cleaned = String(title || '')
    .replace(/\[[^\]]*]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
  // Drop dashed/SxxExx episode tokens and container ext so fold == franchise head
  cleaned = cleaned
    .replace(/\s*[-–~]\s*\d{1,3}(?:v\d+)?(?:\s*[-–~]\s*\d{1,3}(?:v\d+)?)?\b/gi, ' ')
    .replace(/\bS\d{1,2}E\d{1,3}\b/gi, ' ')
    .replace(/\.(?:mkv|mp4|avi)\b/gi, ' ')
  const body = foldAlnum(stripSeasonWords(cleaned).body || cleaned)
  if (!body) return false
  // Distinct arc / subtitle beyond the franchise head
  if (body.startsWith(head) && body.length >= head.length + 6) return false
  return body === head || head.startsWith(body)
}

/**
 * Multi-season remux / batch packs — not actionable single-episode coverage.
 * Expand often finds these via bare romaji; they must not force group_coverage_gap.
 * @param {string} title
 */
function isPackOnlyTitle (title) {
  const t = String(title || '')
  if (/\bbatch\b/i.test(t)) return true
  if (/\(\s*\d{1,3}\s*[-–~]\s*\d{1,3}\s*\)/.test(t)) return true
  // Strip single-ep dashed forms so "Cour 2 - 01" / "S3 - 01" / "Title - 01"
  // are not mistaken for multi-ep ranges ("01 ~ 11").
  const stripped = t
    .replace(/\b(?:part|cour|season)\s*\d{1,2}\s*[-–]\s*\d{1,3}\b/gi, ' ')
    .replace(/\bS\d{1,2}\s*[-–]\s*\d{1,3}\b/gi, ' ')
    .replace(/\bS\d{1,2}E\d{1,3}\b/gi, ' ')
  if (/\b\d{1,3}\s*[-–~]\s*\d{1,3}\b/.test(stripped)) return true
  if (/\bEp\.?\s*\d{1,3}\s*[-–~]\s*\d{1,3}\b/i.test(t)) return true
  // Multi-season packs ("Seasons 1-2") — not single-ep "Season 2 - 01"
  if (
    /\bseasons?\s*\d+\s*[-–~&+/]\s*\d+/i.test(t) &&
    !/\bseason\s+\d{1,2}\s*[-–]\s*\d{1,3}\b/i.test(t)
  ) {
    return true
  }
  if (/\bS0?\d+\s*[-–~&+/]\s*S0?\d+/i.test(t)) return true
  if (/\+\s*(?:OVA|ONA|Specials?|Movies?|Films?)\b/i.test(t)) return true
  return false
}

function isErai (g) {
  return /^erai-raws$/i.test(String(g || ''))
}

function classifyMiss ({
  nonSeadex,
  groupsMissing,
  eraiStatus,
  budgetHits,
  expandHits,
  budgetAccepted,
  expandAccepted,
  bareStemHits
}) {
  if (eraiStatus === 'erai_miss_stem') return 'erai_miss_stem'
  const keyGroupGap = KEY_GROUPS.some((g) =>
    groupsMissing.some((x) => x.toLowerCase() === g.toLowerCase())
  )
  // ≥3 expand-only groups only matter when the budget itself is thin — popular
  // titles (FMA:B) often have obscure BD fansubs on bare expand that never
  // rank into the 4-query Nyaa window, which is not a stem bug.
  if (keyGroupGap || (groupsMissing.length >= 3 && nonSeadex < 12)) {
    return 'group_coverage_gap'
  }
  // Index has the show (bare stem hits) but nothing for this episode → not a stem bug
  if (nonSeadex === 0 && bareStemHits > 0 && expandAccepted === 0) return 'index_empty'
  if (nonSeadex === 0 && expandHits > 0 && expandAccepted > 0) return 'english_stem_starved'
  if (nonSeadex === 0 && budgetHits === 0 && expandHits === 0) return 'no_index_hits'
  if (nonSeadex === 0) return 'seadex_only'
  return null
}

async function eraiVerify (target, settings, { dry = false } = {}) {
  const seasonHint = Number(target.seasonHint)
  // Prefer budget stems (already demoted/ordered) over raw searchPriority nicks
  const bases = [
    ...(target.searchQueries || []),
    ...(target.searchPriority || [])
  ].filter((s, i, arr) => arr.indexOf(s) === i).slice(0, 6)
  /** @type {string[]} */
  const qs = []
  const ep = String(target.nextEpisode).padStart(2, '0')
  for (const stem of bases) {
    if (!isLatinSearchable(stem) && !/^[a-z0-9. ]+$/i.test(stem)) continue
    const body = stripSeasonWords(stem).body || stem
    qs.push(`${stem} Erai-raws`)
    qs.push(`${body} - ${ep} Erai-raws`)
    if (seasonHint > 1) {
      const ord = seasonOrdinalLabel(seasonHint)
      if (ord) qs.push(`${body} ${ord} Season - ${ep} Erai-raws`)
      qs.push(`${body} S${seasonHint} Erai-raws`)
    }
  }
  const uniq = [...new Set(qs.map((q) => q.trim()).filter(Boolean))].slice(0, 8)
  const { items, queryHits } = await runQueries(
    uniq.map((q) => ({ q, role: 'erai_verify' })),
    { dry }
  )
  const { accepted } = await rankAccept(items, target, settings)
  const eraiHits = accepted.filter((a) => isErai(a.group) || /\[Erai-raws\]/i.test(a.title))
  // Batch packs alone are not proof the stem finds single-ep Erai releases
  const actionable = eraiHits.filter((a) => !isPackOnlyTitle(a.title))
  return {
    queries: queryHits,
    hitCount: actionable.length,
    samples: (actionable.length ? actionable : eraiHits).slice(0, 5).map((a) => a.title)
  }
}

/**
 * Full probe for one library entry.
 */
async function probeEntry (entry, { dry = false } = {}) {
  const episode = probeEpisode(entry)
  const mappings = dry ? null : await fetchAniMappings(entry.id)
  const seadexItems = dry ? [] : await fetchSeadex(entry.id)

  const budgetTarget = buildTarget(entry, mappings, episode, { expand: false })
  const expandTarget = buildTarget(entry, mappings, episode, { expand: true })

  // Production path: cheap wave (2–3) then expand synonym×forms only on miss.
  const budgetSpecs = buildCheapSearchQueries(budgetTarget, DEFAULT_SETTINGS, {
    maxQueries: BUDGET_MAX
  })
  const expandSpecs = buildExpandSearchQueries(expandTarget, DEFAULT_SETTINGS, {
    maxQueries: EXPAND_MAX,
    excludeQs: budgetSpecs.map((s) => s.q)
  })
  const expandAll = expandSpecs

  console.log(`\n▶ ${entry.id} · ${budgetTarget.displayTitle} · ep ${episode} · ${entry.listStatus}`)
  console.log(`  stems(budget): ${budgetTarget.searchQueries.join(' | ')}`)
  console.log(`  queries(budget/cheap): ${budgetSpecs.map((s) => s.q).join(' | ')}`)
  console.log(`  queries(expand): ${expandAll.map((s) => s.q).slice(0, 6).join(' | ')}${expandAll.length > 6 ? ' …' : ''}`)

  const budgetRun = await runQueries(budgetSpecs, { dry })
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
        releaseGroup: tr.releaseGroup || ''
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
          releaseGroup: tr.releaseGroup || ''
        })
      }
    }
  }

  const budgetRanked = await rankAccept(budgetRun.items, budgetTarget, DEFAULT_SETTINGS)
  const seadexRanked = await rankAccept(seadexNamed.length ? seadexNamed : seadexNyaaShaped, budgetTarget, DEFAULT_SETTINGS)

  if (!dry) await sleep(GAP_MS)
  const expandRun = await runQueries(expandAll, { dry })
  const expandRanked = await rankAccept(expandRun.items, expandTarget, DEFAULT_SETTINGS)

  const groupsApp = groupsOf(budgetRanked.accepted.filter((a) => !isPackOnlyTitle(a.title)))
  const groupsExpandAll = groupsOf(expandRanked.accepted)
  // Coverage gap uses single-ep / non-pack expand hits only — season remux packs
  // (Judas/VULKAN Grisaia collections) are not stem-budget failures.
  // Also drop franchise-head-only S1 noise on season>1 (HorribleSubs on bare
  // "Made in Abyss - 01") so KEY_GROUPS gaps stay real.
  const franchiseHead = auditFranchiseHead(budgetTarget)
  /** @type {Map<string, any>} */
  const expandItemsByTitle = new Map(
    (expandRun.items || []).map((it) => [String(it.title || '').toLowerCase(), it])
  )
  const expandForCoverage = expandRanked.accepted.filter((a) => {
    if (isPackOnlyTitle(a.title)) return false
    if (isFranchiseHeadOnlySequelNoise(a.title, franchiseHead, Number(budgetTarget.seasonHint) || 0)) {
      return false
    }
    // Group-tagged expand-only hits are not production-reachable → not a stem gap
    const src = expandItemsByTitle.get(String(a.title || '').toLowerCase())
    if (src && isExpandGroupOnlyHit(src)) return false
    return true
  })
  const groupsExpand = groupsOf(expandForCoverage)
  const groupsMissing = groupsExpand.filter((g) => !groupsApp.some((a) => a.toLowerCase() === g.toLowerCase()))
  // groupsExpandDiagnostic kept for logging when packs inflate expand
  void groupsExpandAll

  // Non-pack budget accepts only — batch packs must not satisfy the ≥1 hit bar alone
  const nonSeadex = budgetRanked.accepted.filter((a) => !isPackOnlyTitle(a.title)).length
  const packBudget = budgetRanked.accepted.filter((a) => isPackOnlyTitle(a.title)).length
  // SeaDex-only when nothing else (including packs) matched via Nyaa budget
  const seadexOnly = nonSeadex === 0 && packBudget === 0 && seadexRanked.accepted.length > 0

  // Pack-only Erai batches (Another 01~12) do not count as a live single-ep stem hit
  let eraiInBudget = budgetRanked.accepted.some(
    (a) => (isErai(a.group) || /\[Erai-raws\]/i.test(a.title)) && !isPackOnlyTitle(a.title)
  )
  let eraiInExpand = expandForCoverage.some(
    (a) => isErai(a.group) || /\[Erai-raws\]/i.test(a.title)
  )
  let eraiStatus = eraiInBudget ? 'erai_present' : null
  /** @type {any} */
  let eraiVerifyResult = null

  if (!eraiInBudget) {
    eraiVerifyResult = await eraiVerify(budgetTarget, DEFAULT_SETTINGS, { dry })
    if (eraiVerifyResult.hitCount > 0) {
      eraiStatus = eraiInExpand || groupsMissing.some((g) => isErai(g))
        ? 'erai_miss_stem'
        : 'erai_found_on_verify'
      // If verify found Erai but budget didn't, it's a stem miss when expand also has it
      if (!eraiInBudget && (eraiInExpand || eraiVerifyResult.hitCount > 0)) {
        // Prefer erai_miss_stem when expand/verify has it and app doesn't
        if (!eraiInBudget) eraiStatus = 'erai_miss_stem'
      }
    } else {
      eraiStatus = 'erai_absent_confirmed'
    }
  }

  // Refine: if verify found actionable (non-pack) Erai and budget didn't → miss_stem
  if (!eraiInBudget && eraiVerifyResult?.hitCount > 0) {
    eraiStatus = 'erai_miss_stem'
  }

  // Ghost Erai on expand (group tag without verify hits) must not force coverage_gap
  const groupsMissingForGap =
    eraiStatus === 'erai_absent_confirmed'
      ? groupsMissing.filter((g) => !isErai(g))
      : groupsMissing

  // Old/catalog shows (DearS) often exist only as complete batches — not a stem bug
  // when the budget finds matching packs, expand has no singles, and Erai is absent.
  const packOnlyOk =
    nonSeadex === 0 &&
    packBudget >= 1 &&
    expandForCoverage.length === 0 &&
    eraiStatus === 'erai_absent_confirmed'

  const bareStemHits = (budgetRun.queryHits || [])
    .filter((h) => h.role === 'bare_stem')
    .reduce((n, h) => n + (h.count || 0), 0)

  const missClass = packOnlyOk
    ? null
    : classifyMiss({
        nonSeadex,
        groupsMissing: groupsMissingForGap,
        eraiStatus,
        budgetHits: budgetRun.items.length,
        expandHits: expandRun.items.length,
        budgetAccepted: budgetRanked.accepted.length,
        expandAccepted: expandRanked.accepted.length,
        bareStemHits
      })

  const keyGroupGap = KEY_GROUPS.some((g) =>
    groupsMissingForGap.some((x) => x.toLowerCase() === g.toLowerCase())
  )
  const passed =
    (nonSeadex >= 1 || packOnlyOk) &&
    eraiStatus !== 'erai_miss_stem' &&
    !keyGroupGap &&
    !(groupsMissingForGap.length >= 3 && nonSeadex < 12)

  // Special: seadex_only is a fail even if no group gap
  const ok = (passed && !seadexOnly) || packOnlyOk
  // Episode not on index yet (show resolves, target ep missing) → terminal, not a fix loop
  const terminalEmpty = missClass === 'index_empty'
  const status = ok ? 'ok' : (terminalEmpty ? 'index_empty' : 'miss')

  const result = {
    id: entry.id,
    title: budgetTarget.displayTitle,
    english: entry.title?.english || null,
    listStatus: entry.listStatus,
    progress: entry.progress || 0,
    episode,
    seasonHint: budgetTarget.seasonHint ?? null,
    absoluteEpisode: budgetTarget.absoluteEpisode ?? null,
    mappingTitles: budgetTarget.mappingTitles,
    searchPriority: budgetTarget.searchPriority,
    stemsBudget: budgetTarget.searchQueries,
    stemsExpand: expandTarget.searchQueries,
    queriesBudget: budgetSpecs.map((s) => ({ q: s.q, role: s.role })),
    queriesExpand: expandAll.map((s) => ({ q: s.q, role: s.role })),
    budgetQueryHits: budgetRun.queryHits,
    expandQueryHits: expandRun.queryHits,
    nonSeadexCount: nonSeadex,
    seadexAccepted: seadexRanked.accepted.length,
    seadexOnly,
    acceptedSample: budgetRanked.accepted.slice(0, 8),
    expandSample: expandRanked.accepted.slice(0, 8),
    rejectSample: budgetRanked.rejects.slice(0, 8),
    groups_app: groupsApp,
    groups_expand: groupsExpand,
    groups_missing_from_app: groupsMissingForGap,
    eraiStatus,
    eraiVerify: eraiVerifyResult,
    missClass: ok ? null : (missClass || (nonSeadex === 0 ? (seadexOnly ? 'seadex_only' : 'no_index_hits') : 'unknown')),
    status,
    probedAt: new Date().toISOString()
  }

  console.log(`  nonSeaDex=${nonSeadex} seadex=${seadexRanked.accepted.length} erai=${eraiStatus}`)
  console.log(`  groups_app=[${groupsApp.join(', ')}]`)
  console.log(`  groups_expand=[${groupsExpand.join(', ')}]`)
  if (groupsExpandAll.length !== groupsExpand.length) {
    console.log(`  groups_expand_packs=[${groupsExpandAll.filter((g) => !groupsExpand.includes(g)).join(', ')}]`)
  }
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

function isTerminal (status) {
  return ['ok', 'fixed', 'erai_absent_confirmed', 'no_safe_rule', 'index_empty', 'skipped'].includes(status) ||
    // erai_absent_confirmed can be terminal when combined with ok non-seadex
    false
}

function entryTerminal (rec) {
  if (!rec) return false
  return ['ok', 'fixed', 'no_safe_rule', 'index_empty', 'skipped'].includes(rec.status)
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
    skipped: 0,
    erai_present: 0,
    erai_found_on_verify: 0,
    erai_absent_confirmed: 0,
    erai_miss_stem: 0,
    group_coverage_gap: 0
  }
  /** @type {Record<string, number>} */
  const missingGroupFreq = {}
  /** @type {Record<string, number>} */
  const missTaxonomy = {}

  for (const r of rows) {
    if (!r) { counts.pending++; continue }
    if (counts[r.status] != null) counts[r.status]++
    else if (r.status === 'ok' || r.status === 'fixed') counts[r.status]++
    else if (r.status === 'miss') counts.miss++
    else counts.pending++
    if (r.eraiStatus && counts[r.eraiStatus] != null) counts[r.eraiStatus]++
    if (r.missClass === 'group_coverage_gap') counts.group_coverage_gap++
    if (r.missClass) missTaxonomy[r.missClass] = (missTaxonomy[r.missClass] || 0) + 1
    for (const g of r.groups_missing_from_app || []) {
      missingGroupFreq[g] = (missingGroupFreq[g] || 0) + 1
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
  lines.push('| # | id | title | list | status | miss | erai | nonSD | missing groups |')
  lines.push('|---|---|---|---|---|---|---|---|---|')
  entries.forEach((e, i) => {
    const r = catalog.entries[String(e.id)]
    const title = (r?.title || e.title?.romaji || e.title?.english || '').replace(/\|/g, '/')
    const st = r?.status || 'pending'
    const miss = r?.missClass || ''
    const erai = r?.eraiStatus || ''
    const nsd = r?.nonSeadexCount ?? ''
    const missG = (r?.groups_missing_from_app || []).slice(0, 5).join(', ')
    lines.push(`| ${i + 1} | ${e.id} | ${title} | ${e.listStatus} | ${st} | ${miss} | ${erai} | ${nsd} | ${missG} |`)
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

function nextPending (library, catalog) {
  for (const e of library.entries) {
    if (!entryTerminal(catalog.entries[String(e.id)])) return e
  }
  return null
}

async function main () {
  const args = parseArgs(process.argv.slice(2))
  fs.mkdirSync(args.progress, { recursive: true })

  if (args.export) {
    const token = readToken()
    const lib = await exportLibrary(token, args.library)
    const catalog = loadCatalog(args.progress)
    writeProgressMd(args.progress, lib, catalog)
    return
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

  /**
   * @param {any} entry
   * @param {{ keepFixed?: boolean }} [opts]
   */
  async function probeAndSave (entry, opts = {}) {
    const prev = catalog.entries[String(entry.id)]
    const result = await probeEntry(entry, { dry: args.dry })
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
    console.log(`\nSaved probe-${entry.id}.json · status=${result.status} miss=${result.missClass}`)
    return result
  }

  if (args.probeBatch > 0) {
    let done = 0
    let miss = null
    while (done < args.probeBatch) {
      const entry = nextPending(lib, catalog)
      if (!entry) {
        console.log('All entries terminal.')
        break
      }
      const result = await probeAndSave(entry)
      done++
      if (result.status === 'ok' || result.status === 'fixed' || result.status === 'index_empty') {
        continue
      }
      miss = result
      break
    }
    writeProgressMd(args.progress, lib, catalog)
    if (miss) {
      console.log(`\nBatch stopped on miss id=${miss.id} class=${miss.missClass}`)
      process.exitCode = 2
    } else {
      console.log(`\nBatch complete · probed ${done}`)
    }
    return
  }

  let entry = null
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
    console.log('Usage: --export | --probe-next | --probe-id <id> | --probe-batch <n> | --status')
    return
  }

  const result = await probeAndSave(entry, { keepFixed: true })
  process.exitCode = result.status === 'ok' || result.status === 'fixed' ? 0 : 2
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
