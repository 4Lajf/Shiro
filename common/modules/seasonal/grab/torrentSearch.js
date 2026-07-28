/**
 * Built-in Nyaa torrent search for the torrent modal.
 * Same parse/resolve/query path as AutoGrab (`buildSearchQueries` + `acceptCandidate` + shared ranking).
 * Modal softens group preference into ranks (lists all groups); resolution is
 * left open here so the search modal can filter client-side by rssQuality.
 * AutoGrab hard-picks via `pick.js` / `acceptCandidate`.
 */
import { SEASONAL } from '@/modules/bridge.js'
import { parseReleaseTitle } from '@/modules/anime/anitomyParse.js'
import { getAniMappings } from '@/modules/anime/anime.js'
import { anidbEidFromMappings } from '@/modules/anime/aniIds.js'
import { getSeasonalSettings } from '../settings.js'
import { collectMediaTitles } from './workQueue.js'
import { expandTitleVariants, titlesFromAniMappings, stripSeasonWords } from './titleNormalize.js'
import { buildCheapSearchQueries, buildExpandSearchQueries } from './simpleSearchQueries.js'
import { acceptCandidate } from './filters.js'
  import { scoreReleaseQuality } from './releaseQuality.js'
import {
  preferenceRank,
  totalReleaseScore,
  compareReleaseCandidates
} from './rankCandidates.js'
import { enrichResultScores, sortEngineFromSettings } from './sortEngine.js'
import { normalizeTorrentId } from './enqueue.js'
import { pickEpisodeRules, absoluteFromMappings, seasonHintFromMappings } from './episodeMapping.js'
import { resolveReleaseToTarget } from './resolve.js'
import { cascadeSearch, DEFAULT_HOST_TIMEOUT_MS, LONG_HOST_TIMEOUT_MS } from './cascadeSearch.js'
import { writable } from 'simple-store-svelte'
import Debug from 'debug'

const debug = Debug('ui:seasonal:torrentSearch')
const SEARCH_GAP_MS = 500
/** Stop further Nyaa queries once we have enough unique hits to rank. */
const EARLY_STOP_HITS = 20
const LOG_REJECT_SAMPLES = 12

/** One-shot longer timeout for the next modal cascade (retry after timeouts). */
let pendingHostTimeoutMs = null
/** Next modal cascade should also hit extended hosts (TsukiHime) + retry timed-out sources. */
let pendingIncludeExtended = false

/**
 * Meta from the last modal cascade — timeouts / timings for the torrent UI.
 * @type {import('simple-store-svelte').Writable<{
 *   timedOutHosts: string[],
 *   timings: { host: string, ms: number, ok: boolean, timedOut?: boolean, count: number }[],
 *   hostTimeoutMs: number,
 *   at: number,
 *   extendedDone: boolean,
 *   extendedAvailable: boolean
 * }>}
 */
export const torrentSearchMeta = writable({
  timedOutHosts: [],
  timings: [],
  hostTimeoutMs: DEFAULT_HOST_TIMEOUT_MS,
  at: 0,
  extendedDone: false,
  extendedAvailable: false
})

/** Ask the next modal search to wait longer per host. */
export function requestLongerHostTimeout (ms = LONG_HOST_TIMEOUT_MS) {
  pendingHostTimeoutMs = Math.max(DEFAULT_HOST_TIMEOUT_MS, Number(ms) || LONG_HOST_TIMEOUT_MS)
}

/** Ask the next modal search to include extended (slow) hosts. */
export function requestIncludeExtended () {
  pendingIncludeExtended = true
}

function takeHostTimeoutMs (settings) {
  const next = pendingHostTimeoutMs
  pendingHostTimeoutMs = null
  return Math.max(
    1000,
    Number(next) || Number(settings?.hostTimeoutMs) || DEFAULT_HOST_TIMEOUT_MS
  )
}

function takeIncludeExtended () {
  const next = pendingIncludeExtended
  pendingIncludeExtended = false
  return next
}

/**
 * Always-on console diagnostics for modal Nyaa search.
 * electron-log stringifies extra args as "[object Object]" in the terminal — JSON-encode payloads.
 * @param {string} stage
 * @param {...any} args
 */
function nyaaLog (stage, ...args) {
  const encoded = args.map((a) => {
    if (a == null || typeof a !== 'object') return a
    try {
      return JSON.stringify(a, null, 2)
    } catch {
      return String(a)
    }
  })
  console.log(`[Nyaa] ${stage}`, ...encoded)
  debug(`${stage}`, ...args)
}

/**
 * @param {string} [raw]
 * @returns {number}
 */
function parseNyaaSize (raw) {
  const s = String(raw || '').trim()
  if (!s) return 0
  const m = s.match(/^([\d.]+)\s*([KMGT])i?B$/i)
  if (!m) return 0
  const n = Number(m[1])
  if (!Number.isFinite(n)) return 0
  const unit = m[2].toUpperCase()
  const mult = { K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 }[unit] || 1
  return Math.round(n * mult)
}

/**
 * @param {import('./types.js').NyaaItem[]} a
 * @param {import('./types.js').NyaaItem[]} b
 */
function mergeItems (a, b) {
  const seen = new Set(a.map((i) => i.infoHash || i.guid || i.link).filter(Boolean))
  const out = [...a]
  for (const item of b || []) {
    const key = item.infoHash || item.guid || item.link
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

/**
 * TsukiHime-only extended search (slower mirror; opt-in from the torrent modal).
 * @param {import('../../../../extensions').TorrentQuery} options
 * @returns {Promise<import('../../../../extensions').TorrentResult[]>}
 */
export async function searchExtendedTorrentResults (options) {
  return searchNyaaTorrentResults({ ...options, extendedOnly: true })
}

/**
 * @param {import('../../../../extensions').TorrentQuery & { extendedOnly?: boolean }} options
 * @returns {Promise<import('../../../../extensions').TorrentResult[]>}
 */
export async function searchNyaaTorrentResults (options) {
  const media = options?.media
  const episode = Number(options?.episode)
  const extendedOnly = !!options?.extendedOnly
  if (!media?.id || !Number.isFinite(episode) || episode < 1) {
    nyaaLog('abort', { reason: 'bad_input', mediaId: media?.id, episode: options?.episode })
    return []
  }

  const settings = getSeasonalSettings()
  const perShow = settings.perShow?.[media.id] || {}

  let mappings = null
  try {
    mappings = await getAniMappings(media.id)
  } catch (e) {
    debug('ani.zip mappings failed', media.id, e)
  }
  const mappingTitles = titlesFromAniMappings(mappings)
  const seasonHint = options.season
    || seasonHintFromMappings(mappings)
    || stripSeasonWords(media.title?.romaji || media.title?.english || '').season
    || undefined
  const absoluteEpisode = options.absoluteEpisode
    ?? absoluteFromMappings(mappings, episode)
    ?? undefined

  const { searchPriority, matchTitles } = collectMediaTitles(media, perShow, { mappingTitles })
  const { titles, searchQueries } = expandTitleVariants(matchTitles, {
    forSearch: searchPriority,
    seasonHint: seasonHint || undefined
  })
  const epRules = pickEpisodeRules(perShow)

  /** @type {import('./types.js').GrabTarget} */
  const target = {
    anilistId: media.id,
    idMal: media.idMal,
    titles,
    searchQueries,
    progress: Math.max(0, episode - 1),
    nextEpisode: episode,
    latestAired: episode,
    behind: 0,
    preferredGroup: perShow.preferredGroup,
    enabled: perShow.enabled !== false,
    resolution: options.resolution || settings.resolution,
    cover: media.coverImage?.extraLarge || media.coverImage?.large || '',
    displayTitle: media.title?.userPreferred || media.title?.romaji || String(media.id),
    absoluteEpisode,
    seasonHint: seasonHint || undefined,
    anidbAid: mappings?.mappings?.anidb_id != null ? Number(mappings.mappings.anidb_id) : undefined,
    anidbEid: anidbEidFromMappings(mappings, episode) ?? undefined,
    mediaIsAdult: !!media.isAdult,
    mediaGenres: Array.isArray(media.genres) ? media.genres.slice() : undefined,
    ...epRules
  }

  nyaaLog(extendedOnly ? 'extended_start' : 'start', {
    mediaId: media.id,
    displayTitle: target.displayTitle,
    episode,
    extendedOnly,
    season: seasonHint ?? null,
    absoluteEpisode: absoluteEpisode ?? null,
    anidbAid: target.anidbAid ?? null,
    anidbEid: target.anidbEid ?? null,
    resolution: target.resolution || '(any)',
    epRules,
    mappingTitles,
    perShow: {
      preferredGroup: perShow.preferredGroup || null,
      enabled: perShow.enabled !== false,
      episodeNumbering: perShow.episodeNumbering || null,
      episodeOffset: perShow.episodeOffset ?? null,
      titleOverrides: perShow.titleOverrides || null
    },
    settings: {
      trustedFirst: settings.trustedFirst !== false,
      allowRemake: !!settings.allowRemake,
      groups: settings.groups || [],
      resolution: settings.resolution || ''
    },
    matchTitles,
    searchPriority,
    titles,
    searchQueries
  })

  if (!titles.length && !searchQueries.length && !target.anidbEid && !target.anilistId) {
    nyaaLog('abort', { reason: 'no_latin_titles', mediaId: media.id, rawTitles: media?.title })
    return []
  }

  const extendedAvailable = !!(target.anilistId || target.anidbAid)
  const hostTimeoutMs = takeHostTimeoutMs(settings)
  const includeExtended = extendedOnly || takeIncludeExtended()
  if (!extendedOnly) {
    torrentSearchMeta.value = {
      timedOutHosts: [],
      timings: [],
      hostTimeoutMs,
      at: 0,
      extendedDone: false,
      extendedAvailable
    }
  }
  const cascade = await cascadeSearch(target, settings, {
    debug: true,
    modal: true,
    hostTimeoutMs,
    extendedOnly,
    includeExtended
  })
  const usenetOn = !!settings.usenet?.enabled
  /** Keep NZB hits even when Usenet is off — UI folds them under an expandable notice. */
  /** @type {import('./types.js').NyaaItem[]} */
  let items = cascade.items || []
  const timedOutHosts = cascade.debug?.timedOutHosts || []
  torrentSearchMeta.value = {
    ...torrentSearchMeta.value,
    timedOutHosts: extendedOnly
      ? [...new Set([...(torrentSearchMeta.value.timedOutHosts || []), ...timedOutHosts])]
      : timedOutHosts,
    timings: extendedOnly
      ? [...(torrentSearchMeta.value.timings || []), ...(cascade.debug?.timings || [])]
      : (cascade.debug?.timings || []),
    hostTimeoutMs: cascade.debug?.hostTimeoutMs || hostTimeoutMs,
    at: Date.now(),
    extendedDone: includeExtended || extendedOnly || torrentSearchMeta.value.extendedDone,
    extendedAvailable
  }
  nyaaLog(extendedOnly ? 'extended_cascade' : 'cascade', {
    itemCount: items.length,
    nzbCount: items.filter((i) => i.kind === 'nzb').length,
    usenetOn,
    hostTimeoutMs,
    timedOutHosts,
    timings: cascade.debug?.timings,
    debug: cascade.debug,
    sample: items.slice(0, 8).map((i) => ({ title: i.title, host: i.host, kind: i.kind }))
  })

  // If cascade returned nothing, fall back to cheap→expand Nyaa waves
  let fallbackQueries = []
  if (!items.length && !extendedOnly) {
    const cheap = buildCheapSearchQueries(target, settings, { maxQueries: 3 })
    const expand = buildExpandSearchQueries(target, settings, {
      maxQueries: 10,
      excludeQs: cheap.map((s) => s.q)
    })
    const querySpecs = [...cheap, ...expand]
    fallbackQueries = querySpecs.map((s) => s.q)
    nyaaLog('queries_fallback', querySpecs.map((s) => ({ q: s.q, role: s.role, wave: s.wave })))
    for (let i = 0; i < querySpecs.length; i++) {
      const spec = querySpecs[i]
      const q = spec.q
      const res = await SEASONAL.searchNyaa(q, { trustedOnly: false })
      const hit = Array.isArray(res) ? res : res?.items
      if (hit?.length) items = mergeItems(items, hit)
      if (items.length >= EARLY_STOP_HITS) break
      if (i < querySpecs.length - 1) {
        await new Promise((r) => setTimeout(r, SEARCH_GAP_MS))
      }
    }
  }

  if (!items.length) {
    nyaaLog('empty', {
      reason: 'no_rss_hits',
      mediaId: media.id,
      episode,
      triedQueries: fallbackQueries
    })
    return []
  }

  nyaaLog('candidates', {
    unique: items.length,
    sample: items.slice(0, 8).map((i) => ({
      title: i.title,
      seeders: i.seeders,
      trusted: !!i.trusted,
      remake: !!i.remake
    }))
  })

  // Modal: list all episode matches — rank trusted/groups/resolution, don't hard-drop untrusted.
  const hardSettings = {
    ...settings,
    groups: [],
    resolution: '',
    trustedFirst: settings.trustedFirst,
    allowUntrustedDownloads: true
  }
  const hardTarget = {
    ...target,
    preferredGroup: undefined,
    resolution: ''
  }

  /** @type {Array<{ item: import('./types.js').NyaaItem, parsed: any, rank: number, quality: number }>} */
  const accepted = []
  /** @type {Record<string, number>} */
  const skipCounts = { parse: 0, no_match: 0, wrong_episode: 0, remake: 0, other: 0 }
  /** @type {Array<{ title: string, reason: string, parsedEp?: any, animeTitle?: string, group?: string }>} */
  const rejectSamples = []

  /**
   * @param {string} reason
   * @param {import('./types.js').NyaaItem} item
   * @param {any} [parsed]
   */
  const noteReject = (reason, item, parsed) => {
    const key = reason in skipCounts ? reason : 'other'
    skipCounts[key] = (skipCounts[key] || 0) + 1
    if (rejectSamples.length < LOG_REJECT_SAMPLES) {
      rejectSamples.push({
        title: item.title,
        reason,
        parsedEp: parsed?.episodeNumber,
        animeTitle: parsed?.animeTitle,
        group: parsed?.releaseGroup
      })
    }
  }

  const judged = await Promise.all(items.map(async (item) => {
    let parsed
    try {
      parsed = await parseReleaseTitle(item.title)
      if (parsed && !parsed.raw) parsed = { ...parsed, raw: { file_name: item.title } }
      else if (parsed?.raw && !parsed.raw.file_name) parsed.raw.file_name = item.title
    } catch {
      return { item, reject: 'parse' }
    }

    const resolved = await resolveReleaseToTarget(parsed, target, {
      seadex: !!(item.seadex || item.seadexBest || item.host === 'seadex'),
      host: item.host
    })
    if (!resolved.ok) {
      return { item, parsed, reject: resolved.reason || 'no_match' }
    }

    const parsedForFilter = { ...parsed, episodeNumber: resolved.episode }
    const verdict = acceptCandidate(item, parsedForFilter, hardTarget, hardSettings, {})
    if (!verdict.ok) {
      return { item, parsed: parsedForFilter, reject: verdict.reason || 'other' }
    }

    const engine = sortEngineFromSettings(settings)
    const quality = scoreReleaseQuality(item.title, parsedForFilter, {
      preferredResolution: target.resolution || settings.resolution,
      preferredCodecs: engine.preferredCodecs,
      assumeDefaults: !(item.seadex || item.seadexBest)
    })
    const kind = item.kind === 'nzb' ? 'nzb' : 'torrent'
    const totalScore = kind === 'nzb'
      ? quality
      : totalReleaseScore(item.title, parsedForFilter, {
        preferredResolution: target.resolution || settings.resolution,
        preferredCodecs: engine.preferredCodecs,
        assumeDefaults: !(item.seadex || item.seadexBest),
        seeders: item.seeders
      })
    const row = {
      item,
      parsed: parsedForFilter,
      preferenceRank: preferenceRank(parsedForFilter, target, settings, item),
      qualityScore: quality,
      totalScore,
      seeders: kind === 'nzb' ? 0 : (item.seeders || 0),
      trusted: !!item.trusted,
      seadex: !!item.seadex,
      seadexBest: !!item.seadexBest,
      kind,
      host: item.host,
      title: item.title,
      parseObject: parsedForFilter
    }
    enrichResultScores(row, {
      preferredResolution: target.resolution || settings.resolution,
      preferredCodecs: engine.preferredCodecs,
      seadex: !!(item.seadex || item.seadexBest)
    })
    return row
  }))

  for (const row of judged) {
    if (row.reject) {
      noteReject(row.reject, row.item, row.parsed)
      continue
    }
    accepted.push(row)
  }

  const trustedFirst = settings.trustedFirst !== false
  const engine = sortEngineFromSettings(settings)
  const rankOpts = { trustedFirst, sortEngine: engine, settings, target }

  // "Best Release" badge = same Sort Engine winner as list / AutoGrab order
  const bestPref = [...accepted].sort((a, b) => compareReleaseCandidates(a, b, rankOpts))[0] || null

  // Display order matches AutoGrab pick (seed health included when Sort Engine weighs it)
  accepted.sort((a, b) => compareReleaseCandidates(a, b, rankOpts))

  nyaaLog('filter', {
    mediaId: media.id,
    episode,
    accepted: accepted.length,
    total: items.length,
    skipCounts,
    rejectSamples,
    acceptedSample: accepted.slice(0, 5).map(({ item, parsed, preferenceRank: rank, qualityScore, totalScore }) => ({
      title: item.title,
      ep: parsed.episodeNumber,
      group: parsed.releaseGroup,
      rank,
      qualityScore,
      totalScore,
      trusted: !!item.trusted,
      seeders: item.seeders
    }))
  })

  if (!accepted.length) {
    nyaaLog('empty', {
      reason: 'all_filtered',
      mediaId: media.id,
      episode,
      skipCounts,
      hint: 'Check rejectSamples: no_match = title mismatch, wrong_episode = ep/S# mapping, remake = remake blocked'
    })
  }

  return accepted.map((row) => {
    const { item, preferenceRank: rank, qualityScore, totalScore } = row
    return {
      title: item.title,
      link: item.kind === 'nzb' ? (item.nzbUrl || item.link || '') : normalizeTorrentId(item),
      seeders: item.seeders || 0,
      leechers: 0,
      downloads: 0,
      hash: item.infoHash || '',
      size: parseNyaaSize(item.size),
      date: item.pubDate ? new Date(item.pubDate) : new Date(),
      accuracy: rank <= 5 ? 'high' : 'medium',
      type: bestPref && item.infoHash && bestPref.item.infoHash === item.infoHash ? 'best' : 'alt',
      trusted: !!item.trusted,
      remake: !!item.remake,
      qualityScore,
      totalScore,
      preferenceRank: rank,
      _breakdown: row._breakdown,
      _axis: row._axis,
      _codec: row._codec,
      _audio: row._audio,
      kind: item.kind === 'nzb' ? 'nzb' : 'torrent',
      nzbUrl: item.nzbUrl || (item.kind === 'nzb' ? item.link : undefined),
      /** True when this is an NZB hit but Usenet download client is not configured */
      usenetUnconfigured: item.kind === 'nzb' && !usenetOn,
      seadex: !!item.seadex,
      seadexBest: !!item.seadexBest,
      host: item.host
    }
  }).filter((r) => r.link || r.hash || r.nzbUrl)
}
