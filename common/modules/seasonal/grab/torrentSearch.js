/**
 * Built-in Nyaa torrent search for the torrent modal.
 * Uses SEASONAL.searchNyaa + the same parse/resolve path as AutoGrab, then ranks by
 * Seasonal preferred groups / resolution. Hard filters: trustedOnly + allowRemake.
 */
import { SEASONAL } from '@/modules/bridge.js'
import { parseReleaseTitle } from '@/modules/anime/anitomyParse.js'
import { getSeasonalSettings } from '../settings.js'
import { collectMediaTitles } from './workQueue.js'
import { expandTitleVariants } from './titleNormalize.js'
import { buildSearchQueries } from './searchQueries.js'
import { acceptCandidate, groupLadder } from './filters.js'
import { normalizeTorrentId } from './enqueue.js'
import { pickEpisodeRules } from './episodeMapping.js'
import { resolveReleaseToTarget } from './resolve.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:torrentSearch')
const SEARCH_GAP_MS = 350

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
 * Rank lower = better. Preferred groups / resolution boost; not a hard reject.
 * @param {any} parsed
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} settings
 */
function preferenceRank (parsed, target, settings, item) {
  const ladder = groupLadder(target, settings).map((g) => (g == null ? null : String(g).toLowerCase()))
  const group = String(parsed?.releaseGroup || '').trim().toLowerCase()
  let rank = 50
  if (ladder[0] == null) rank = 10
  else {
    const idx = ladder.indexOf(group)
    rank = idx >= 0 ? idx : 40
  }
  const wantRes = String(target.resolution || settings.resolution || '')
  if (wantRes) {
    const got = String(parsed?.videoResolution || item?.title || '')
    if (!got.includes(wantRes) && !got.includes(`${wantRes}p`)) rank += 5
  }
  // Prefer trusted when Trusted only is on (soft — still show others)
  if (settings.trustedOnly && !item?.trusted) rank += 15
  return rank
}

/**
 * @param {import('../../../../extensions').TorrentQuery} options
 * @returns {Promise<import('../../../../extensions').TorrentResult[]>}
 */
export async function searchNyaaTorrentResults (options) {
  const media = options?.media
  const episode = Number(options?.episode)
  if (!media?.id || !Number.isFinite(episode) || episode < 1) return []

  const settings = getSeasonalSettings()
  const perShow = settings.perShow?.[media.id] || {}
  const { searchPriority, matchTitles } = collectMediaTitles(media, perShow)
  const { titles, searchQueries } = expandTitleVariants(matchTitles, {
    forSearch: searchPriority,
    seasonHint: options.season || undefined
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
    absoluteEpisode: options.absoluteEpisode ?? undefined,
    seasonHint: options.season || undefined,
    ...epRules
  }

  if (!titles.length && !searchQueries.length) {
    debug(`no searchable latin titles for ${media.id}`)
    return []
  }

  const querySpecs = buildSearchQueries(target, settings)
  /** @type {import('./types.js').NyaaItem[]} */
  let items = []
  for (const spec of querySpecs) {
    const q = spec.q
    const res = await SEASONAL.searchNyaa(q, { trustedOnly: false })
    const hit = Array.isArray(res) ? res : res?.items
    if (res?.ok === false) debug(`Nyaa search failed: ${res?.error || q}`)
    if (hit?.length) items = mergeItems(items, hit)
    await new Promise((r) => setTimeout(r, SEARCH_GAP_MS))
  }

  if (!items.length) {
    debug(`no Nyaa hits for ${media.id} ep ${episode}`)
    return []
  }

  // Modal: only hard-reject remakes (when disallowed). Trusted/groups/resolution rank results.
  const hardSettings = {
    ...settings,
    groups: [],
    resolution: '',
    trustedOnly: false
  }
  const hardTarget = {
    ...target,
    preferredGroup: undefined,
    resolution: ''
  }

  /** @type {Array<{ item: import('./types.js').NyaaItem, parsed: any, rank: number }>} */
  const accepted = []
  let skipTitle = 0
  let skipEp = 0
  let skipHard = 0
  let skipParse = 0

  for (const item of items) {
    let parsed
    try {
      parsed = await parseReleaseTitle(item.title)
      // Keep full line for title resolve fallback (parentheses often carry AL romaji)
      if (parsed && !parsed.raw) parsed = { ...parsed, raw: { file_name: item.title } }
      else if (parsed?.raw && !parsed.raw.file_name) parsed.raw.file_name = item.title
    } catch {
      skipParse++
      continue
    }

    const resolved = await resolveReleaseToTarget(parsed, target)
    if (!resolved.ok) {
      if (resolved.reason === 'no_match') skipTitle++
      else if (resolved.reason === 'wrong_episode') skipEp++
      else skipTitle++
      continue
    }

    const parsedForFilter = { ...parsed, episodeNumber: resolved.episode }
    const verdict = acceptCandidate(item, parsedForFilter, hardTarget, hardSettings, {})
    if (!verdict.ok) {
      skipHard++
      continue
    }

    accepted.push({
      item,
      parsed: parsedForFilter,
      rank: preferenceRank(parsedForFilter, target, settings, item)
    })
  }

  accepted.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank
    return (b.item.seeders || 0) - (a.item.seeders || 0)
  })

  debug(
    `Nyaa modal ${media.id} ep ${episode}: ${accepted.length}/${items.length} ok` +
      ` (parse=${skipParse} title=${skipTitle} ep=${skipEp} trusted/remake=${skipHard})`
  )

  return accepted.map(({ item, rank }, idx) => ({
    title: item.title,
    link: normalizeTorrentId(item),
    seeders: item.seeders || 0,
    leechers: 0,
    downloads: 0,
    hash: item.infoHash || '',
    size: parseNyaaSize(item.size),
    date: item.pubDate ? new Date(item.pubDate) : new Date(),
    accuracy: rank <= 5 ? 'high' : 'medium',
    type: idx === 0 ? 'best' : 'alt'
  })).filter((r) => r.link || r.hash)
}
