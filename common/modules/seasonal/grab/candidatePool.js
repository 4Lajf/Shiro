/**
 * AutoGrab's candidates: the extension results, as the torrent modal gets them (owner 2026-11-02: "The app should relay only on
 * our api and not search on it's own"). The built-in Shiru source (`shiruSource.js`: the release index, then its small fallback)
 * when it is on, and every enabled installed extension, merged into one pool that `pickAcceptableRelease` ranks.
 *
 * Rows from installed extensions are never trusted on their say-so: they pass the same identity judgement, and AutoGrab's trust
 * gate and delivery walk treat them as untrusted unless Anime Tosho lists them.
 */
import { detectReleaseLanguage, releaseLanguageLabel } from '@/modules/anime/releaseLanguage.js'
import { shiruSourceEnabled, shiruSourceItems } from '@/modules/extensions/shiruSource.js'
import { pickAcceptableRelease } from './pick.js'
import { mergeByHash } from './mergeByHash.js'
import { NYAA_UNAVAILABLE_REASON } from './nyaaRetry.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:candidatePool')

/**
 * Tag every non-English row so the UI can fold it into its own labelled section, and the picker can prefer English.
 * @param {import('./types.js').NyaaItem[]} list
 */
export function tagForeignReleases (list) {
  return (list || []).map((it) => {
    if (it.fallbackLanguage) return it
    // null means English or untagged; a RAW is not English either, so it is tagged too.
    const lang = detectReleaseLanguage(it.title)
    if (!lang) return it
    return { ...it, fallbackLanguage: true, languageLabel: releaseLanguageLabel(it.title) }
  })
}

/**
 * How long nyaa.si stays the source a release must come from (owner rule F1): an episode aired within this window is fresh, and
 * its pick waits for nyaa when the built-in fallback's nyaa search failed; anything older takes Anime Tosho NEW's answer.
 */
export const NYAA_FRESH_WINDOW_MS = 48 * 60 * 60 * 1000

/** @param {unknown} value an epoch (ms or s) or a date string */
function instantMs (value) {
  if (value == null || value === '') return null
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? (value < 1e11 ? value * 1000 : value) : null
  const ms = Date.parse(String(value))
  return Number.isFinite(ms) ? ms : null
}

/**
 * Whether the target episode is past nyaa's fresh window: it aired (AniList's broadcast instant, else ani.zip's air date) at least
 * that long ago, or nothing dates it and the show is known not to be airing.
 * @param {import('./types.js').GrabTarget} target @param {number} [now]
 */
export function pastNyaaFreshWindow (target, now = Date.now()) {
  const aired = instantMs(target?.airedAt) ?? instantMs(target?.episodeAirDate)
  if (aired != null) return now - aired >= NYAA_FRESH_WINDOW_MS
  return target?.airing === false
}

/**
 * The query an installed extension gets for an AutoGrab target: the handler's options (`getTorrentResults`), built from the
 * target AutoGrab already resolved.
 * @param {import('./types.js').GrabTarget} target
 */
export function extensionQueryOf (target) {
  return {
    anilistId: target.anilistId,
    media: { id: target.anilistId, title: { userPreferred: target.displayTitle || '' }, format: target.format || null, isAdult: !!target.mediaIsAdult },
    anidbAid: target.anidbAid || undefined,
    anidbEid: target.anidbEid || undefined,
    titles: (target.rawSearchTitles?.length ? target.rawSearchTitles : target.titles) || [],
    episode: target.nextEpisode,
    season: target.seasonHint,
    absoluteEpisode: target.absoluteEpisode,
    episodeCount: Number(target.latestAired) || undefined,
    resolution: target.resolution || '',
    exclusions: []
  }
}

/**
 * An installed extension's result as a search row. Untrusted and unremade whatever it claims; unknown counts stay null.
 * @param {any} result a `TorrentResult` @param {string} key the extension's key
 * @returns {import('./types.js').NyaaItem | null}
 */
export function extensionPoolRow (result, key) {
  const hash = String(result?.hash || '').trim().toLowerCase()
  const title = typeof result?.title === 'string' ? result.title.trim() : ''
  if (!title || !/^[a-f0-9]{40}$/.test(hash)) return null
  const count = (/** @type {any} */ v) => (Number.isSafeInteger(v) && v >= 0 ? v : null)
  const size = Number(result.size)
  const date = result.date ? new Date(result.date) : null
  return /** @type {any} */ ({
    title,
    link: String(result.link || ''),
    guid: String(result.link || hash),
    infoHash: hash,
    host: `extension:${key}`,
    kind: 'torrent',
    trusted: false,
    remake: false,
    seeders: count(result.seeders),
    leechers: count(result.leechers),
    downloads: count(result.downloads),
    size: Number.isFinite(size) && size > 0 ? size : '',
    pubDate: date && Number.isFinite(+date) ? date.toISOString() : ''
  })
}

/**
 * Every enabled installed extension's rows for the target (the handler, imported late: it is renderer-only).
 * @param {import('./types.js').GrabTarget} target
 */
async function installedExtensionRows (target) {
  try {
    const { installedExtensionResults } = await import('@/modules/extensions/handler.js')
    const results = await installedExtensionResults(extensionQueryOf(target))
    return results.map(({ result, key }) => extensionPoolRow(result, key)).filter(Boolean)
  } catch (e) {
    debug('installed extensions failed', e)
    return []
  }
}

/**
 * AutoGrab's search: the pool from the extension results, and the picker's answer over it. The shape the picker returns, plus
 * `items` and `debug`; a fresh episode whose built-in fallback could not ask nyaa is deferred (`nyaaFailures`, the next poll asks
 * again) unless Anime Tosho answered rows for an older one.
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} settings
 * @param {{ ledger?: any, now?: number, sources?: { own?: (t: any) => Promise<any>, installed?: (t: any) => Promise<any[]>, ownEnabled?: () => boolean } }} [opts]
 *   `sources` (tests): stand-ins for the built-in source and the installed extensions
 */
export async function searchCandidatePool (target, settings, opts = {}) {
  const own = opts.sources?.own || shiruSourceItems
  const installed = opts.sources?.installed || installedExtensionRows
  const ownEnabled = opts.sources?.ownEnabled || shiruSourceEnabled
  const [ownAnswer, extensionRows] = await Promise.all([
    ownEnabled() ? own(target) : Promise.resolve(null),
    installed(target)
  ])
  const debugInfo = {
    shiru: ownAnswer ? { via: ownAnswer.via, indexStatus: ownAnswer.indexStatus, rows: ownAnswer.items.length, failures: ownAnswer.failures } : { off: true },
    extensionRows: extensionRows.length,
    missingAnidbEid: !target.anidbEid && !!target.anilistId
  }
  const items = tagForeignReleases(mergeByHash(ownAnswer?.items || [], extensionRows))
  const nyaaFailures = (ownAnswer?.failures || []).filter((f) => f.host === 'nyaa')
  const olderAnswered = pastNyaaFreshWindow(target, typeof opts.now === 'number' ? opts.now : Date.now()) && ownAnswer?.toshoRows > 0
  if (nyaaFailures.length && !olderAnswered) {
    return {
      ok: false,
      item: null,
      event: null,
      skips: [],
      reason: NYAA_UNAVAILABLE_REASON,
      nyaaFailures,
      items,
      debug: { ...debugInfo, itemCount: items.length, deferred: NYAA_UNAVAILABLE_REASON }
    }
  }
  const pick = await pickAcceptableRelease(items, target, settings, { ...opts.ledger, preferDelivery: settings?.usenet?.preferDelivery || 'auto' })
  return { ...pick, items, debug: { ...debugInfo, itemCount: items.length, pickKind: pick.ok ? (pick.kind || pick.pick?.winner?.kind || 'torrent') : null } }
}
