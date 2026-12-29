import { settings } from '@/modules/settings.js'
import { sleep, isValidNumber } from '@/modules/util.js'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { getMediaMaxEp } from '@/modules/anime/anime.js'
import { resolveAniMappings } from '@/modules/anime/aniIds.js'
import { checkForZero } from '@/components/MediaHandler.svelte'
import { status } from '@/modules/networking.js'
import { extensionManager } from '@/modules/extensions/manager.js'
import { SUPPORTS } from '@/modules/support.js'
import { TORRENT } from '@/modules/bridge.js'
import { parseExtensionResults } from './extensionResults.js'
import { isStructuredListPayload, hashesMissingSeeders } from './extensionList.js'
import { cache, caches } from '@/modules/cache.js'
import { installedExtensionsMayRun } from './sourceConflict.js'
import { atMostEvery } from '@/modules/notFinal.js'
import { proxy } from 'comlink'
import Debug from 'debug'
const debug = Debug('ui:extensions')

/** @typedef {import('../../../extensions').TorrentQuery} Options */
/** @typedef {import('../../../extensions').TorrentResult} Result */

// Both desktop and Android play through bundled libmpv, which natively decodes HEVC, MPEG2, AC3, EAC3, DTS, TrueHD, MLP, Atmos, and dual audio.
const exclusions = []

/**
 * Build the rich episode/mapping `TorrentQuery` passed to both standard (`single`/`batch`/`movie`)
 * and structured-list (`list`) extension workers.
 * @param {{ media: import('@/modules/providers/anilist/al.d.ts').Media, episode?: number, resolution?: string }} opts
 * @returns {Promise<Options>}
 */
export async function buildTorrentQueryOptions ({ media, episode, resolution = '', titleOverrides = null, episodeNumbering = null, episodeOffset = null }) {
  const aniDBMeta = await resolveAniMappings(media)
  const { anidb_id: anidbAid, imdb_id: imdbAid, thetvdb_id: tvdbAid, themoviedb_id: mvdbAid } = aniDBMeta?.mappings || {}
  const mappingsE = ((anidbAid || tvdbAid) && (await ALtoAniDBEpisode({ media, episode }, aniDBMeta))) || {}
  const anidbEid = anidbAid && mappingsE?.anidbEid
  const tvdbEid = tvdbAid && mappingsE?.tvdbId
  debug(`AniDB Mapping: ${anidbAid} ${anidbEid}`)

  const baseTitles = createTitles(media)
  const extraTitles = Array.isArray(titleOverrides) ? titleOverrides.map((t) => String(t || '').trim()).filter(Boolean) : []
  const titles = extraTitles.length ? [...new Set([...extraTitles, ...baseTitles])] : baseTitles
  const effEpisode = episodeNumbering === 'offset' && Number.isFinite(Number(episodeOffset)) && Number.isFinite(Number(episode))
    ? Number(episode) + Number(episodeOffset)
    : episode

  return {
    anilistId: media.id,
    episodeCount: getMediaMaxEp(media),
    media,
    mappingsA: aniDBMeta?.mappings || {},
    mappingsE,
    season: mappingsE?.seasonNumber,
    episode: effEpisode,
    beforeSeason: mappingsE?.airedBeforeSeasonNumber,
    afterSeason: mappingsE?.airedAfterSeasonNumber,
    absoluteEpisode: mappingsE?.absoluteEpisodeNumber ?? mappingsE?.episodeNumber,
    beforeEpisode: mappingsE?.airedBeforeEpisodeNumber,
    afterEpisode: mappingsE?.airedAfterEpisodeNumber,
    anidbAid,
    anidbEid,
    tvdbAid,
    tvdbEid,
    imdbAid,
    mvdbAid,
    titles,
    resolution,
    ...(episodeNumbering ? { episodeNumbering } : {}),
    ...(Number.isFinite(Number(episodeOffset)) && Number(episodeOffset) !== 0 ? { episodeOffset: Number(episodeOffset) } : {}),
    exclusions: settings.value.enableExternal ? [] : exclusions,
    isAndroid: SUPPORTS.isAndroid
  }
}

/**
 * Lightweight check for whether at least one enabled installed torrent extension implements `list(query)`
 * (structured release lists for Shiro's local ranker / AutoGrab).
 */
export async function hasEnabledListExtension () {
  if (!installedExtensionsMayRun()) return false
  await extensionManager.whenReady.promise
  const extensionSources = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
  for (const key of Object.keys(extensionSources)) {
    const source = extensionSources[key]
    if ((source?.type ?? 'torrent') !== 'torrent' || (source?.nsfw && settings.value.adult === 'none')) continue
    if (!settings.value.extensionsNew?.[key]?.enabled) continue
    const worker = await extensionManager.whenExtensionReady(key)
    if (!worker || typeof worker.hasList !== 'function') continue
    try {
      if (await worker.hasList()) return true
    } catch {}
  }
  return false
}

/**
 * Query enabled installed extensions that implement the optional structured `list(query)` method
 * (returning a `.list.json` v2 or `RankResponse` for Shiro's local client-side ranker).
 * Supports streaming approximate progress (`onProgress`) and partial ranked lists (`onPartial`)
 * while multi-source extensions are still fetching slower hosts.
 * Automatically runs native `TORRENT.scrape` on returned torrent hashes missing seeder counts when Auto-scrape is enabled.
 *
 * @param {{ media: import('@/modules/providers/anilist/al.d.ts').Media, episode?: number, resolution?: string, fresh?: boolean,
 *   onProgress?: ((event: { progress: number, stage?: string, found?: number, sourceKey: string, sourceName: string }) => void) | null,
 *   onPartial?: ((event: { list: any, sourceKey: string, sourceName: string }) => void) | null }} opts
 * @returns {Promise<{ hasListSource: boolean, list: any, scrapedChecks: Record<string, { seeders: number, at: number }>, sourceKey: string | null, sourceName: string | null, errors: Array<{ message: string }> }>}
 */
export async function getExtensionListResults ({ media, episode, resolution = '', fresh = false, allowedKeys = null, titleOverrides = null, episodeNumbering = null, episodeOffset = null, onProgress = null, onPartial = null }) {
  await extensionManager.whenReady.promise
  const extensionSources = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
  const allowedSet = Array.isArray(allowedKeys) ? new Set(allowedKeys) : null
  const allKeys = !installedExtensionsMayRun() ? [] : Object.keys(extensionSources).filter((key) => !allowedSet || allowedSet.has(key))
  const listWorkers = []
  for (const key of allKeys) {
    const source = extensionSources[key]
    if ((source.type ?? 'torrent') !== 'torrent' || (source?.nsfw && settings.value.adult === 'none')) continue
    if (!settings.value.extensionsNew?.[key]?.enabled) continue
    const worker = await extensionManager.whenExtensionReady(key)
    if (!worker || typeof worker.hasList !== 'function') continue
    let supportsList = false
    try { supportsList = await worker.hasList() } catch { supportsList = false }
    if (supportsList) listWorkers.push({ key, source, worker })
  }
  if (!listWorkers.length) return { hasListSource: false, list: null, scrapedChecks: {}, sourceKey: null, sourceName: null, errors: [] }

  const options = await buildTorrentQueryOptions({ media, episode, resolution, titleOverrides, episodeNumbering, episodeOffset })
  const errors = []
  for (const { key, source, worker } of listWorkers) {
    const sourceName = source?.name || source?.id || key
    const wantsStream = typeof onProgress === 'function' || typeof onPartial === 'function'
    const onUpdate = wantsStream
      ? proxy((evt) => {
          if (!evt || typeof evt !== 'object') return
          if (evt.type === 'progress' && typeof onProgress === 'function') {
            onProgress({
              progress: Number.isFinite(Number(evt.progress)) ? Math.max(0, Math.min(1, Number(evt.progress))) : 0,
              stage: typeof evt.stage === 'string' ? evt.stage : '',
              ...(Number.isSafeInteger(evt.found) ? { found: evt.found } : {}),
              sourceKey: key,
              sourceName
            })
          } else if (evt.type === 'partial' && typeof onPartial === 'function' && isStructuredListPayload(evt.list)) {
            onPartial({ list: evt.list, sourceKey: key, sourceName })
          }
        })
      : null
    try {
      const reply = await worker.queryList(options, status.value !== 'offline', { ...settings.value.extensionsNew?.[key], fresh }, onUpdate)
      if (reply?.errors?.length) errors.push(...reply.errors)
      if (isStructuredListPayload(reply?.list)) {
        /** @type {Record<string, { seeders: number, at: number }>} */
        const scrapedChecks = {}
        const missing = settings.value.torrentAutoScrape ? hashesMissingSeeders(reply.list) : []
        if (missing.length && status.value !== 'offline' && !(SUPPORTS.isTV && !TORRENT.isPortReady?.())) {
          try {
            const id = Math.trunc(Math.random() * Number.MAX_SAFE_INTEGER).toString()
            const scraped = await Promise.race([
              TORRENT.scrape(id, missing),
              sleep(9_000).then(() => null)
            ])
            const now = Date.now()
            for (const row of scraped || []) {
              const h = String(row?.hash || row?.infoHash || '').toLowerCase()
              const complete = Number(row?.complete ?? row?.seeders)
              if (h && Number.isSafeInteger(complete) && complete >= 0) scrapedChecks[h] = { seeders: complete, at: now }
            }
          } catch (error) {
            debug('Extension list scrape failed:', error?.message || error)
          }
        }
        return { hasListSource: true, list: reply.list, scrapedChecks, sourceKey: key, sourceName, errors }
      }
    } catch (error) {
      debug(`Extension list ${key} failed:`, error)
      errors.push({ message: error?.message || String(error) })
    }
  }
  return { hasListSource: true, list: null, scrapedChecks: {}, sourceKey: listWorkers[0].key, sourceName: listWorkers[0].source?.name || listWorkers[0].source?.id || listWorkers[0].key, errors }
}

/**
 * The installed extensions' results for the torrent modal. They run only while the custom release-index source is off
 * (`installedExtensionsMayRun`, sourceConflict.js): the Shiro source's list is the index server's (`POST /rank`, rankedModal.js),
 * which the modal asks itself.
 * @param {{media: import('@/modules/providers/anilist/al.d.ts').Media, episode?: number, batch: boolean, movie: boolean, resolution: string}} opts
 * @returns {Promise<Map<string, { name: string, icon?: string, promise: Promise<any> }>>}
 * Returns a Map of extension results keyed by extension id, each containing metadata and a result promise.
 */
export async function getTorrentResults({ media, episode, batch, movie, resolution, allowedKeys = null }) {
  debug(`Fetching sources for ${media?.id}:${media?.title?.userPreferred} ${episode} ${batch} ${movie} ${resolution}`)
  const options = await buildTorrentQueryOptions({ media, episode, resolution })

  return queryExtensions('torrent', options, { movie, batch }, async (results) => {
    // Deduped and parsed for the card (`extensionResults.js`).
    const deduped = await parseExtensionResults(results)
    if (!deduped.length) return []
    // Nyaa (and most sources) already include seeder counts — don't block the UI on tracker scrape.
    // Only scrape when Auto-scrape is on and entries are missing peer data entirely.
    const missingPeers = deduped.some(e => e.seeders == null && e.leechers == null)
    if (!settings.value.torrentAutoScrape || !missingPeers) {
      await updatePeerCounts(deduped, true)
      return deduped
    }
    return updatePeerCounts(deduped, false)
  }, allowedKeys)
}

/**
 * @param {'torrent'} type
 * @param {object} options
 * @param {object} queryTypes
 * @param {function} processResults
 * @param {string[] | null} [allowedKeys]
 */
/** A source that failed its check is checked again when a search needs it: at most once in five minutes per source (notFinal.js). */
const recheckSource = atMostEvery({ everyMs: 5 * 60_000 })

async function queryExtensions(type, options, queryTypes, processResults, allowedKeys = null) {
  await extensionManager.whenReady.promise
  const promises = new Map()
  const extensionSources = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
  const allowedSet = Array.isArray(allowedKeys) ? new Set(allowedKeys) : null
  // Never beside the built-in source (owner: "don't let any other extensions run while the default one is on"), whatever
  // their saved switches say (sourceConflict.js).
  const allExtensionKeys = type === 'torrent' && !installedExtensionsMayRun() ? [] : Object.keys(extensionSources).filter((key) => !allowedSet || allowedSet.has(key))

  for (const key of allExtensionKeys) {
    const source = extensionSources[key]
    if ((source.type ?? 'torrent') === type && (!source?.nsfw || settings.value.adult !== 'none')) {
      const promise = (async () => {
        try {
          const extensionEnabled = settings.value.extensionsNew?.[key]?.enabled
          const worker = extensionEnabled && await extensionManager.whenExtensionReady(key)
          if (!worker) {
            if (!extensionEnabled) return { results: [], errors: [{ message: 'Extension is not enabled.. skipping...' }] }
            debug(`Extension ${key} is not available`)
            // A source that failed its check was off until the app was restarted, the viewer pressed its retry button, or the
            // connection dropped and came back. A search that needs it now has it checked again, quietly and at most once in
            // five minutes, so the next search finds it if it is back (owner 2026-11-11: "doing anything as final is scary").
            recheckSource(key, () => extensionManager.validateExtension(key, { quiet: true }))
            return { results: [], errors: [{ message: `Source ${source?.name || source?.id} is currently unavailable` }] }
          }
          const { results, errors } = await worker.query(options, queryTypes, status.value !== 'offline', settings.value.extensionsNew?.[key])
          if (errors?.length && !JSON.stringify(errors)?.match(/no anidb[ae]id provided/i)) throw new Error(errors?.map(error => (error?.message || JSON.stringify(error)).replace(/\\n/g, ' ').replace(/"/g, '')).join('\n') || 'Unknown error')
          else if (errors?.length) throw new Error('Source ' + source.id + ' found no results.')
          debug(`Extension ${key} found ${results?.length} results with ${errors?.length} errors`)
          return await processResults(results)
        } catch (error) {
          debug(`Extension ${key} failed: ${error}`)
          return { results: [], errors: [{ message: error?.[0]?.message || error?.message }] }
        }
      })()
      promises.set(key, { name: source?.name || source?.id, icon: source?.icon, promise })
    }
  }

  if (!promises.size) {
    debug(status.value !== 'offline' ? `No ${type} sources configured` : `Detected ${type} sources but they are inactive`)
    return new Map([
      ['NaN', {
        name: 'no-sources',
        promise: Promise.resolve({
          results: [],
          errors: [{ message: status.value !== 'offline' ? 'An extension is required to search for episodes.' : 'Sources are inactive.. found no results.' }]
        })
      }]
    ])
  }
  return promises
}

const peerCache = new Map()
export async function updatePeerCounts(entries, cacheOnly = false) {
  const now = Date.now()
  if (cacheOnly) {
    let updatedEntries = 0
    for (const entry of entries) {
      const cached = peerCache.get(entry.hash)
      if (cached && ((now - cached.timestamp) < 600_000 || status.value === 'offline')) {
        entry.downloads = cached.downloads
        entry.leechers = cached.leechers
        entry.seeders = cached.seeders
        updatedEntries++
      }
    }
    debug(`Cache-only mode: applied cached peer counts to ${updatedEntries} entries`)
    return entries
  }

  const toScrape = entries.filter(entry => {
    const cached = peerCache.get(entry.hash)
    return !cached || ((now - cached.timestamp) > 90_000 && status.value !== 'offline')
  })

  for (const entry of entries) {
    const cached = peerCache.get(entry.hash)
    if (cached) {
      entry.downloads = cached.downloads
      entry.leechers = cached.leechers
      entry.seeders = cached.seeders
    }
  }

  if (!toScrape.length) {
    debug('All peer counts are fresh, returning cached entries...')
    return entries
  }

  if (SUPPORTS.isTV && !TORRENT.isPortReady?.()) {
    debug('Skipping passive peer scrape while TV torrent engine is dormant')
    return entries
  }

  const id = Math.trunc(Math.random() * Number.MAX_SAFE_INTEGER).toString()
  debug(`Updating peer counts for ${toScrape.length} entries (${entries.length - toScrape.length} served from cache)`)

  const updated = await Promise.race([
    TORRENT.scrape(id, toScrape.map(entry => entry.hash)),
    sleep(9_000).then(() => { throw new Error('Scrape timed out') })
  ]).catch(error => {
    debug('Scrape failed:', error.message)
    return null
  })
  debug('Scrape complete')

  const scrapedHashes = new Set((updated || []).map(entry => entry.hash))
  for (const { hash, complete, downloaded, incomplete } of updated || []) {
    const entry = entries.find(e => e.hash === hash)
    if (entry) {
      entry.downloads = downloaded
      entry.leechers = incomplete
      entry.seeders = complete
    }
    peerCache.set(hash, { downloads: downloaded, leechers: incomplete, seeders: complete, timestamp: Date.now() })
  }

  for (const entry of toScrape) {
    if (!scrapedHashes.has(entry.hash)) {
      // Do not invent 0 for unmeasured rows — that would poison later cache-only reads.
      peerCache.set(entry.hash, {
        downloads: entry.downloads ?? null,
        leechers: entry.leechers ?? null,
        seeders: entry.seeders ?? null,
        timestamp: Date.now()
      })
    }
  }

  debug(`Scraped ${(updated || []).length} entries, ${entries.length - toScrape.length} from cache`)
  return entries
}

// TODO: https://anilist.co/anime/13055/
/**
 * @param {{media: import('@/modules/providers/anilist/al.d.ts').Media, episode: number}} param0
 * @param {{episodes: any, episodeCount: number, specialCount: number}} param1
 **/
async function ALtoAniDBEpisode ({ media, episode }, { episodes, episodeCount, specialCount }) {
  debug(`Fetching AniDB episode for ${episode}:${media?.id}:${media?.title?.userPreferred}`)
  if (!isValidNumber(episode) || !Object.values(episodes).length) return
  // if media has no specials or their episode counts don't match
  if (!specialCount || (media.episodes && media.episodes === episodeCount && episodes[Number(episode)])) {
    debug('No specials found, or episode count matches between AL and AniDB')
    return episodes[Number(episode)]
  }
  debug(`Episode count mismatch between AL and AniDB for ${media?.id}:${media?.title?.userPreferred}`)
  let alDate

  // Track zero episodes and offset episode by 1 when searching AniList as matching dates would correlate to episode + 1.
  const hasZeroEpisode = specialCount && await checkForZero(media)
  // Cached media generally contains the full airing schedule including already aired episodes... best to check this first to reduce the number of anilist queries.
  const scheduleNode = media?.airingSchedule?.nodes?.find(node => node.episode === (episode + (hasZeroEpisode ? 1 : 0)))
  if (scheduleNode?.airingAt) {
    debug(`Found airdate in cached media for episode ${episode}:${!!hasZeroEpisode}:${media?.id}:${media?.title?.userPreferred}`)
    alDate = new Date(scheduleNode.airingAt * 1_000)
  } else {
    debug(`No airdate in cached media, querying episodeDate for episode ${episode}:${!!hasZeroEpisode}:${media?.id}:${media?.title?.userPreferred}`)
    let res
    try {
      res = await anilistClient.episodeDate({ id: media.id, ep: episode + (hasZeroEpisode ? 1 : 0) })
    } catch (e) {
      debug(`Failed to get episode (network status: ${status.value}) for ${episode}:${!!hasZeroEpisode}:${media?.id}:${media?.title?.userPreferred}`)
    }

    const airingAt = res?.data?.AiringSchedule?.airingAt
    if (airingAt) {
      alDate = new Date(airingAt * 1_000)
    } else {
      debug(`No airing date found for episode ${episode}`)
      // if media only has one episode or , and airdate doesn't exist use start/end dates
      const oneEpisode = media.episodes === 1 || (!media.episodes && (media.format === 'MOVIE' || media.format === 'OVA' || media.format === 'SPECIAL'))
      if (oneEpisode || episode <= 1) {
        const endDate = media.endDate
        const startDate = media.startDate
        if (startDate?.year && startDate?.month && startDate?.day) { // We can use the start date for 'episode 0 or episode 1' with a series.
          alDate = new Date(startDate.year, startDate.month - 1, startDate.day)
          debug(`Using start date as fallback: ${alDate} for ${episode}:${media?.id}:${media?.title?.userPreferred}`)
        } else if ((oneEpisode && episode <= 1) && endDate?.year && endDate?.month && endDate?.day) { // We can't reliably use the series end date if the number of episodes is not specified, and we are expecting more than one episode.
          alDate = new Date(endDate.year, endDate.month - 1, endDate.day)
          debug(`Using end date as fallback: ${alDate} for ${episode}:${media?.id}:${media?.title?.userPreferred}`)
        } else {
          debug(`No date information available for ${episode}:${media?.id}:${media?.title?.userPreferred}`)
          return episodes[Number(episode)] // Best guess fallback
        }
      } else {
        // For multi-episode shows without airdate, we can't reliably match
        return episodes[Number(episode)]
      }
    }
  }

  debug(`AL Airdate: ${alDate} for ${episode}:${media?.id}:${media?.title?.userPreferred}`)
  return episodeByAirDate(alDate, episodes, episode)
}

/**
 * @param {Date} alDate
 * @param {any} episodes
 * @param {number} episode
 **/
export function episodeByAirDate (alDate, episodes, episode) {
  // TODO handle special cases where anilist reports that 3 episodes aired at the same time because of pre-releases
  if (!+alDate) return episodes[Number(episode)] || episodes[1] // what the fuck, are you braindead anilist?, the source episode number to play is from an array created from AL ep count, so how come it's missing?
  // 1 is key for episode 1, not index

  // find the closest episodes by air date, multiple episodes can have the same air date distance
  // inefficient but reliable
  const closestEpisodes = Object.values(episodes).reduce((prev, curr) => {
    if (!prev[0]) return [curr]
    const prevDate = Math.abs(+new Date(prev[0]?.airdate) - +alDate)
    const currDate = Math.abs(+new Date(curr.airdate) - +alDate)
    if (prevDate === currDate) {
      prev.push(curr)
      return prev
    }
    if (currDate < prevDate) return [curr]
    return prev
  }, [])

  return closestEpisodes.reduce((prev, curr) => {
    return Math.abs(curr.episodeNumber - episode) < Math.abs(prev.episodeNumber - episode) ? curr : prev
  })
}

/** @param {import('@/modules/providers/anilist/al.d.ts').Media} media */
function createTitles (media) {
  // group and de-duplicate
  const groupedTitles = [...new Set(Object.values(media.title || {}).concat(media.synonyms || []).filter(name => name != null && name.length > 3))]
  const titles = []
  /** @param {string} title */
  const appendTitle = title => {
    titles.push(title)

    // replace Season 2 with S2, else replace 2nd Season with S2, but keep the original title
    const match1 = title.match(/(\d)(?:nd|rd|th) Season/i)
    const match2 = title.match(/Season (\d)/i)

    if (match2) {
      titles.push(title.replace(/Season \d/i, `S${match2[1]}`))
    } else if (match1) {
      titles.push(title.replace(/(\d)(?:nd|rd|th) Season/i, `S${match1[1]}`))
    }
  }
  for (const title of groupedTitles) {
    const titleVariants = new Set([title, title.replaceAll('-', ' '), title.replaceAll("'", ''), title.replaceAll('"', ''), title.replaceAll('-', ' ').replaceAll("'", '').replaceAll('"', '')])
    for (const titleVariant of titleVariants) appendTitle(titleVariant)
  }
  return titles
}
