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
import { isStructuredListPayload, hashesMissingSeeders, hashesWithOldCounts } from './extensionList.js'
import { cache, caches } from '@/modules/cache.js'
import { installedExtensionsMayRun } from './sourceConflict.js'
import { askWorker, WorkerClosedError } from './workerLink.js'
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
 * and structured-list (`list`) extension workers. The show's own names and numbering ("Fix the search") are in every one of them.
 * @param {{ media: import('@/modules/providers/anilist/al.d.ts').Media, episode?: number, resolution?: string }} opts
 * @returns {Promise<Options>}
 */
export async function buildTorrentQueryOptions ({ media, episode, resolution = '', titleOverrides = null, episodeNumbering = null, episodeOffset = null }) {
  const fixes = settings.value.seasonal?.perShow?.[media?.id]
  titleOverrides = titleOverrides ?? fixes?.titleOverrides
  episodeNumbering = episodeNumbering ?? fixes?.episodeNumbering
  episodeOffset = episodeOffset ?? fixes?.episodeOffset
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

/** A source that failed its check is checked again when a search needs it: at most once in five minutes per source (notFinal.js). */
const recheckSource = atMostEvery({ everyMs: 5 * 60_000 })
/** @param {string} key */
const recheckDownSource = (key) => recheckSource(key, () => extensionManager.validateExtension(key, { quiet: true }))

/** An update can take the worker's place while it is asked: then the new one is. @param {string} key @param {any} worker @param {(worker: any) => Promise<any>} call */
const ask = (key, worker, call) => askWorker(worker, call, () => extensionManager.whenExtensionReady(key))

/**
 * The enabled installed torrent extensions that implement `list(query)`: the ones running (`ready`) and the ones that cannot be
 * asked now (`down`: the start's check failed, or its code did not load). One that is down is still a source, so "did not answer"
 * is never taken for "no source"; it is checked again for the next search. A loaded one known to have no list is neither.
 * @param {string[] | null} [allowedKeys]
 * @returns {Promise<{ ready: Array<{ key: string, source: any, worker: any }>, down: Array<{ key: string, source: any }> }>}
 */
async function listSources (allowedKeys = null) {
  const ready = []
  const down = []
  if (!installedExtensionsMayRun()) return { ready, down }
  const extensionSources = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
  const allowedSet = Array.isArray(allowedKeys) ? new Set(allowedKeys) : null
  for (const key of Object.keys(extensionSources)) {
    if (allowedSet && !allowedSet.has(key)) continue
    const source = extensionSources[key]
    if ((source?.type ?? 'torrent') !== 'torrent' || (source?.nsfw && settings.value.adult === 'none')) continue
    if (!settings.value.extensionsNew?.[key]?.enabled) continue
    const worker = await extensionManager.whenExtensionReady(key)
    if (worker) {
      try {
        if (typeof worker.hasList === 'function' && await ask(key, worker, (one) => one.hasList())) ready.push({ key, source, worker })
        continue
      } catch {} // it did not answer: it is down
    }
    const waiting = extensionManager.inactiveWorkers.value[key]
    try {
      if (waiting && !(await waiting.hasBadModule()) && !(await waiting.hasList())) continue
    } catch {}
    if (!settings.value.extensionsNew?.[key]?.enabled) continue // switched off or removed meanwhile
    down.push({ key, source })
    recheckDownSource(key)
  }
  return { ready, down }
}

/**
 * Lightweight check for whether at least one enabled installed torrent extension implements `list(query)`
 * (structured release lists for Shiro's local ranker / AutoGrab). One that is down for now counts (`listSources`).
 */
export async function hasEnabledListExtension () {
  if (!installedExtensionsMayRun()) return false
  await extensionManager.whenReady.promise
  const { ready, down } = await listSources()
  return ready.length > 0 || down.length > 0
}

/** Whether a structured list (`isStructuredListPayload`) holds any release. @param {any} list */
const hasReleases = (list) => (Array.isArray(list.releases) ? [list.releases] : Object.values(list.sections || {})).some((rows) => Array.isArray(rows) && rows.length > 0)

/**
 * Query enabled installed extensions that implement the optional structured `list(query)` method
 * (returning a `.list.json` v2 or `RankResponse` for Shiro's local client-side ranker).
 * Supports streaming approximate progress (`onProgress`) and partial ranked lists (`onPartial`)
 * while multi-source extensions are still fetching slower hosts.
 * The first source that has releases answers; one that found nothing does not keep the others from being asked.
 * Automatically runs native `TORRENT.scrape` on returned torrent hashes missing seeder counts, and on the first ones of a list older
 * than a day, when Auto-scrape is enabled.
 *
 * @param {{ media: import('@/modules/providers/anilist/al.d.ts').Media, episode?: number, resolution?: string, fresh?: boolean,
 *   onProgress?: ((event: { progress: number, stage?: string, found?: number, sourceKey: string, sourceName: string }) => void) | null,
 *   onPartial?: ((event: { list: any, sourceKey: string, sourceName: string }) => void) | null }} opts
 * @returns {Promise<{ hasListSource: boolean, list: any, scrapedChecks: Record<string, { seeders: number, at: number, isRecount?: boolean }>, sourceKey: string | null, sourceName: string | null, errors: Array<{ message: string }> }>}
 */
export async function getExtensionListResults ({ media, episode, resolution = '', fresh = false, allowedKeys = null, titleOverrides = null, episodeNumbering = null, episodeOffset = null, onProgress = null, onPartial = null }) {
  await extensionManager.whenReady.promise
  const { ready: listWorkers, down } = await listSources(allowedKeys)
  if (!listWorkers.length && !down.length) return { hasListSource: false, list: null, scrapedChecks: {}, sourceKey: null, sourceName: null, errors: [] }

  const errors = down.map(({ key, source }) => ({ message: `Source ${source?.name || source?.id || key} is currently unavailable` }))
  const options = listWorkers.length ? await buildTorrentQueryOptions({ media, episode, resolution, titleOverrides, episodeNumbering, episodeOffset }) : null
  /** The first list with nothing in it: the answer when no other source has any release. */
  let empty = null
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
      const reply = await ask(key, worker, (one) => one.queryList(options, status.value !== 'offline', { ...settings.value.extensionsNew?.[key], fresh }, onUpdate))
      if (reply?.errors?.length) errors.push(...reply.errors)
      if (isStructuredListPayload(reply?.list) && !hasReleases(reply.list)) {
        empty = empty || { list: reply.list, sourceKey: key, sourceName }
      } else if (isStructuredListPayload(reply?.list)) {
        /** @type {Record<string, { seeders: number, at: number, isRecount?: boolean }>} */
        const scrapedChecks = {}
        const missing = settings.value.torrentAutoScrape ? hashesMissingSeeders(reply.list) : []
        const old = new Set(settings.value.torrentAutoScrape ? hashesWithOldCounts(reply.list, { anilistId: media?.id, episode, resolution, seasonal: settings.value.seasonal, app: settings.value }) : [])
        if ((missing.length || old.size) && status.value !== 'offline' && !(SUPPORTS.isTV && !TORRENT.isPortReady?.())) {
          try {
            const id = Math.trunc(Math.random() * Number.MAX_SAFE_INTEGER).toString()
            const scraped = await Promise.race([
              TORRENT.scrape(id, [...new Set([...old, ...missing])]),
              sleep(9_000).then(() => null)
            ])
            const now = Date.now()
            for (const row of scraped || []) {
              const h = String(row?.hash || row?.infoHash || '').toLowerCase()
              const complete = Number(row?.complete ?? row?.seeders)
              if (h && Number.isSafeInteger(complete) && complete >= 0) scrapedChecks[h] = { seeders: complete, at: now, ...(old.has(h) ? { isRecount: true } : {}) }
            }
          } catch (error) {
            debug('Extension list scrape failed:', error?.message || error)
          }
        }
        return { hasListSource: true, list: reply.list, scrapedChecks, sourceKey: key, sourceName, errors }
      }
    } catch (error) {
      debug(`Extension list ${key} failed:`, error)
      errors.push({ message: error instanceof WorkerClosedError ? `Source ${sourceName} is currently unavailable` : error?.message || String(error) })
    }
  }
  if (empty) return { hasListSource: true, scrapedChecks: {}, ...empty, errors }
  const { key, source } = listWorkers[0] || down[0]
  return { hasListSource: true, list: null, scrapedChecks: {}, sourceKey: key, sourceName: source?.name || source?.id || key, errors }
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
            recheckDownSource(key)
            return { results: [], errors: [{ message: `Source ${source?.name || source?.id} is currently unavailable` }] }
          }
          const { results, errors } = await ask(key, worker, (one) => one.query(options, queryTypes, status.value !== 'offline', settings.value.extensionsNew?.[key]))
          // A source is asked in up to three ways at once; what one of them found stands when another failed.
          if (results?.length) {
            if (errors?.length) debug(`Extension ${key} answered in part:`, errors)
          } else if (errors?.length && !JSON.stringify(errors)?.match(/no anidb[ae]id provided/i)) throw new Error(errors?.map(error => (error?.message || JSON.stringify(error)).replace(/\\n/g, ' ').replace(/"/g, '')).join('\n') || 'Unknown error')
          else if (errors?.length) throw new Error('Source ' + source.id + ' found no results.')
          debug(`Extension ${key} found ${results?.length} results with ${errors?.length} errors`)
          return await processResults(results)
        } catch (error) {
          debug(`Extension ${key} failed: ${error}`)
          return { results: [], errors: [{ message: error instanceof WorkerClosedError ? `Source ${source?.name || source?.id} is currently unavailable` : error?.[0]?.message || error?.message }] }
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

/** By the release's fingerprint. A row with none has no count of its own here: all of those would share one. */
const peerCache = new Map()
/** Some sources write it in capitals, the answer comes in small letters. */
const hashOf = (entry) => String(entry?.hash || '').toLowerCase()
/** Put kept counts on a row. A count nobody could measure (null) does not take away the one the row's source states. */
function applyPeers (entry, { downloads, leechers, seeders }) {
  entry.downloads = downloads ?? entry.downloads
  entry.leechers = leechers ?? entry.leechers
  entry.seeders = seeders ?? entry.seeders
}
export async function updatePeerCounts(entries, cacheOnly = false) {
  const now = Date.now()
  if (cacheOnly) {
    let updatedEntries = 0
    for (const entry of entries) {
      const cached = peerCache.get(hashOf(entry))
      if (cached && ((now - cached.timestamp) < 600_000 || status.value === 'offline')) {
        applyPeers(entry, cached)
        updatedEntries++
      }
    }
    debug(`Cache-only mode: applied cached peer counts to ${updatedEntries} entries`)
    return entries
  }

  const toScrape = entries.filter(entry => {
    if (!entry.hash) return false
    const cached = peerCache.get(hashOf(entry))
    return !cached || ((now - cached.timestamp) > 90_000 && status.value !== 'offline')
  })

  for (const entry of entries) {
    const cached = peerCache.get(hashOf(entry))
    if (cached) applyPeers(entry, cached)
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
    TORRENT.scrape(id, toScrape.map(hashOf)),
    sleep(9_000).then(() => { throw new Error('Scrape timed out') })
  ]).catch(error => {
    debug('Scrape failed:', error.message)
    return null
  })
  debug('Scrape complete')

  const scrapedHashes = new Set((updated || []).map(hashOf))
  for (const row of updated || []) {
    const { complete, downloaded, incomplete } = row
    const hash = hashOf(row)
    const entry = entries.find(e => hashOf(e) === hash)
    if (entry) {
      entry.downloads = downloaded
      entry.leechers = incomplete
      entry.seeders = complete
    }
    peerCache.set(hash, { downloads: downloaded, leechers: incomplete, seeders: complete, timestamp: Date.now() })
  }

  for (const entry of toScrape) {
    if (!scrapedHashes.has(hashOf(entry))) {
      // Do not invent 0 for unmeasured rows — that would poison later cache-only reads.
      peerCache.set(hashOf(entry), {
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
  // An episode with no air date is the farthest of all (a distance that is no number compared as never farther, so it always stayed).
  const distance = (entry) => {
    const ms = Math.abs(+new Date(entry?.airdate) - +alDate)
    return Number.isNaN(ms) ? Infinity : ms
  }
  const closestEpisodes = Object.values(episodes).reduce((prev, curr) => {
    if (!prev[0]) return [curr]
    const prevDate = distance(prev[0])
    const currDate = distance(curr)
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
