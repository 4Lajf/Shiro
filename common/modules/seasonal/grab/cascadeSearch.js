/**
 * Hayase-style multi-host cascade: Wave A → B → C(fallback) → E(extended) → rank once.
 * Wave E (TsukiHime) is opt-in in the modal; AutoGrab runs it only when A–C find nothing usable.
 */
import { SEASONAL } from '@/modules/bridge.js'
import { settings as appSettings } from '@/modules/settings.js'
import { fetchSeadexTorrents } from '@/modules/anime/seadex.js'
import { classifyNsfwMode, hostsFor, hostsInWave } from './nsfwHosts.js'
import { buildCheapSearchQueries, buildExpandSearchQueries } from './simpleSearchQueries.js'
import { pickAcceptableRelease, hasAcceptableRelease } from './pick.js'
import { groupLadder } from './filters.js'
import { preferredSearchEpisode } from './episodeMapping.js'
import { collectDeadTorrentHashes } from './hashRematch.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:cascade')

/** Default per-host wait for modal / AutoGrab cascade (ms). */
export const DEFAULT_HOST_TIMEOUT_MS = 5000
/** Longer wait when the user retries after timeouts. */
export const LONG_HOST_TIMEOUT_MS = 15000
/** Gap between serial API calls during automatic AutoGrab polls (ms). */
export const SERIAL_REQUEST_GAP_MS = 600

export { collectDeadTorrentHashes } from './hashRematch.js'

function sleep (ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * @param {Promise<T>} promise
 * @param {number} ms
 * @param {string} host
 * @returns {Promise<T>}
 * @template T
 */
function withHostTimeout (promise, ms, host) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error(`${host} timed out after ${ms}ms`)
      err.code = 'HOST_TIMEOUT'
      err.host = host
      err.timeoutMs = ms
      reject(err)
    }, ms)
    timer.unref?.()
    promise.then(
      (v) => { clearTimeout(timer); resolve(v) },
      (e) => { clearTimeout(timer); reject(e) }
    )
  })
}

/**
 * @param {import('./nsfwHosts.js').HostId | string} host
 * @param {() => Promise<import('./types.js').NyaaItem[]>} fn
 * @param {number} timeoutMs
 */
async function timedFetchHost (host, fn, timeoutMs) {
  const started = Date.now()
  try {
    const items = await withHostTimeout(fn(), timeoutMs, host)
    const ms = Date.now() - started
    console.log(`[cascade] ${host} ${ms}ms → ${items.length} item${items.length === 1 ? '' : 's'}`)
    return { host, ok: true, timedOut: false, count: items.length, items, ms }
  } catch (e) {
    const ms = Date.now() - started
    const timedOut = e?.code === 'HOST_TIMEOUT'
    console.warn(`[cascade] ${host} ${timedOut ? 'TIMEOUT' : 'failed'} after ${ms}ms`, e?.message || e)
    debug(`${host} failed`, e)
    return {
      host,
      ok: false,
      timedOut,
      count: 0,
      items: [],
      error: e?.message || String(e),
      ms
    }
  }
}

/**
 * @param {import('./types.js').NyaaItem[]} a
 * @param {import('./types.js').NyaaItem[]} b
 */
export function mergeByHash (a, b) {
  const map = new Map()
  for (const it of [...(a || []), ...(b || [])]) {
    const kind = it.kind || 'torrent'
    const key = `${kind}:${it.infoHash || it.guid || it.link || it.title}`
    const prev = map.get(key)
    if (!prev) {
      map.set(key, it)
      continue
    }
    // Keep richer row
    map.set(key, {
      ...prev,
      ...it,
      seeders: Math.max(prev.seeders || 0, it.seeders || 0),
      trusted: !!(prev.trusted || it.trusted),
      seadex: !!(prev.seadex || it.seadex),
      seadexBest: !!(prev.seadexBest || it.seadexBest),
      nzbUrl: it.nzbUrl || prev.nzbUrl
    })
  }
  return [...map.values()]
}

/**
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} seasonalSettings
 */
function mediaStub (target) {
  return {
    id: target.anilistId,
    isAdult: !!target.mediaIsAdult,
    genres: target.mediaGenres || []
  }
}

/**
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} seasonalSettings
 * @param {{
 *   ledger?: { isSeenHash?: Function, isClaimed?: Function },
 *   debug?: boolean,
 *   modal?: boolean,
 *   hostTimeoutMs?: number,
 *   includeExtended?: boolean,
 *   extendedOnly?: boolean,
 *   serial?: boolean,
 *   requestGapMs?: number
 * }} [opts]  `modal: true` fetches hosts in parallel (excl. TsukiHime unless extended).
 *   `extendedOnly` = TsukiHime only. `includeExtended` = primary hosts + TsukiHime.
 *   `serial: true` (automatic AutoGrab polls) runs host/query requests one at a time with an optional gap.
 */
export async function cascadeSearch (target, seasonalSettings, opts = {}) {
  const globalSettings = appSettings.value || {}
  const usenet = seasonalSettings.usenet || globalSettings.usenet || {}
  const usenetOn = !!usenet.enabled
  const preferDelivery = usenet.preferDelivery || 'auto'
  const modal = !!opts.modal
  const extendedOnly = !!opts.extendedOnly
  const includeExtended = !!opts.includeExtended || extendedOnly
  // Modal / manual grab keep parallel fan-out; only automatic polls opt into serial.
  const serial = !modal && !!opts.serial
  const requestGapMs = serial
    ? Math.max(0, Number(opts.requestGapMs) || SERIAL_REQUEST_GAP_MS)
    : 0
  const hostTimeoutMs = Math.max(
    1000,
    Number(opts.hostTimeoutMs) || Number(seasonalSettings.hostTimeoutMs) || DEFAULT_HOST_TIMEOUT_MS
  )

  const nsfwMode = classifyNsfwMode(mediaStub(target), { adult: globalSettings.adult || 'none' })
  if (nsfwMode == null) {
    return {
      ok: false,
      reason: /** @type {const} */ ('adult_blocked'),
      items: [],
      debug: {
        nsfwMode: null,
        hostsScheduled: [],
        hostsSkipped: [{ host: 'all', reason: 'adult_blocked' }],
        waves: [],
        timedOutHosts: [],
        timings: [],
        hostTimeoutMs
      }
    }
  }

  const { hosts, skipped } = hostsFor({
    nsfwMode,
    anilistId: target.anilistId,
    anidbAid: target.anidbAid,
    anidbEid: target.anidbEid,
    usenetOn,
    amenzbKey: usenet.amenzbApiKey || '',
    aninzbOn: usenet.aninzb !== false
  })

  /** @type {import('./types.js').NyaaItem[]} */
  let items = []
  /** @type {any[]} */
  const waves = []
  /** @type {{ host: string, ms: number, ok: boolean, timedOut?: boolean, count: number }[]} */
  const timings = []
  /** @type {string[]} */
  const timedOutHosts = []
  const ladder = groupLadder(target, seasonalSettings)
  const ep = preferredSearchEpisode(target) || target.nextEpisode
  /** @type {Array<{ q: string, role: string, count: number }>} */
  const queryHitLog = []
  const hostCtx = {
    nsfwMode,
    usenet,
    ep,
    seasonalSettings,
    // Cheap Nyaa wave first; expand only when nothing acceptable
    mergeAllQueries: true,
    queryHitLog,
    serial,
    requestGapMs,
    ledger: opts.ledger || {}
  }

  const recordWave = (wave, v) => {
    timings.push({
      host: v.host,
      ms: v.ms ?? 0,
      ok: !!v.ok,
      timedOut: !!v.timedOut,
      count: v.count || 0
    })
    if (v.timedOut) timedOutHosts.push(v.host)
    waves.push({
      wave,
      host: v.host,
      ok: v.ok,
      timedOut: !!v.timedOut,
      count: v.count,
      error: v.error,
      ms: v.ms
    })
    items = mergeByHash(items, v.items || [])
  }

  // Modal UI: hit fast torrent hosts in parallel (TsukiHime is extended-only — often times out).
  if (modal) {
    const torrentHosts = hosts.filter((h) => {
      if (h === 'amenzb' || h === 'aninzb') return false
      if (h === 'tsukihime') return includeExtended
      if (extendedOnly) return false
      return true
    })
    const waveLabel = extendedOnly ? 'extended' : (includeExtended ? 'modal+extended' : 'modal')
    console.log(`[cascade] ${waveLabel} search timeout=${hostTimeoutMs}ms hosts=${torrentHosts.join(',') || '(none)'}`)
    const jobs = torrentHosts.map((host) => {
      const maxQueries = host === 'nyaa' || host === 'sukebei' ? 3 : undefined
      return timedFetchHost(
        host,
        () => fetchHost(host, target, { ...hostCtx, maxQueries, expandMaxQueries: 10 }),
        hostTimeoutMs
      )
    })
    const results = await Promise.allSettled(jobs)
    for (const r of results) {
      const v = r.status === 'fulfilled'
        ? r.value
        : { host: '?', ok: false, timedOut: false, count: 0, items: [], error: String(r.reason), ms: 0 }
      recordWave(extendedOnly ? 'E' : 'modal', v)
    }

    const pick = await pickAcceptableRelease(items, target, {
      ...seasonalSettings,
      // Modal lists untrusted; gate shouldn't pretend nothing matched
      allowUntrustedDownloads: true
    }, {
      ...opts.ledger,
      preferDelivery
    })

    if (timedOutHosts.length) {
      console.warn(`[cascade] timed out: ${timedOutHosts.join(', ')} (timeout=${hostTimeoutMs}ms)`)
    }

    return {
      ...pick,
      items,
      debug: {
        nsfwMode,
        hostsScheduled: torrentHosts,
        hostsSkipped: skipped,
        waves,
        timings,
        timedOutHosts: [...new Set(timedOutHosts)],
        hostTimeoutMs,
        itemCount: items.length,
        ladder,
        preferDelivery,
        pickKind: pick.ok ? (pick.kind || pick.pick?.winner?.kind || 'torrent') : null,
        modal: true,
        extended: includeExtended,
        extendedOnly,
        queryHits: queryHitLog.slice(),
        missingAnidbEid: !target.anidbEid && !!target.anilistId
      }
    }
  }

  // —— Wave A (ID hosts: SeaDex / AnimeTosho / …) ——
  const waveA = hostsInWave(hosts, 'A')
  if (serial) {
    for (let i = 0; i < waveA.length; i++) {
      if (i > 0 && requestGapMs) await sleep(requestGapMs)
      const host = waveA[i]
      const v = await timedFetchHost(host, () => fetchHost(host, target, hostCtx), hostTimeoutMs)
      recordWave('A', v)
    }
  } else {
    const aJobs = waveA.map((host) =>
      timedFetchHost(host, () => fetchHost(host, target, hostCtx), hostTimeoutMs)
    )
    const aResults = await Promise.allSettled(aJobs)
    for (const r of aResults) {
      const v = r.status === 'fulfilled'
        ? r.value
        : { host: '?', ok: false, count: 0, items: [], error: String(r.reason), ms: 0 }
      recordWave('A', v)
    }
  }

  const ledgerOpts = {
    ...opts.ledger,
    preferDelivery
  }

  // When ID hosts already yield an acceptable release, skip tracker waves.
  let hasAcceptable = await hasAcceptableRelease(items, target, seasonalSettings, ledgerOpts)

  // Revive dead torrents via Newznab info_hash= (same release as NZB)
  items = await rematchDeadHashes(items, hosts, usenet, waves, 'A', { serial, requestGapMs })
  hasAcceptable = await hasAcceptableRelease(items, target, seasonalSettings, ledgerOpts)
  const hasTracker = hosts.includes('nyaa') || hosts.includes('sukebei')
  if (!hasAcceptable && hasTracker) {
    const waveC = hostsInWave(hosts, 'C')
    for (let i = 0; i < waveC.length; i++) {
      if (serial && i > 0 && requestGapMs) await sleep(requestGapMs)
      const host = waveC[i]
      const v = await timedFetchHost(
        host,
        () => fetchHost(host, target, { ...hostCtx, maxQueries: 3, expandMaxQueries: 10, mergeAllQueries: true }),
        hostTimeoutMs
      )
      recordWave('C', v)
    }
    // Rematch any new dead tracker hashes before final pick
    items = await rematchDeadHashes(items, hosts, usenet, waves, 'C', { serial, requestGapMs })
    hasAcceptable = await hasAcceptableRelease(items, target, seasonalSettings, ledgerOpts)
  } else {
    waves.push({
      wave: 'C',
      host: 'nyaa|sukebei',
      ok: true,
      count: 0,
      skipped: hasAcceptable ? 'has_acceptable' : 'no_tracker'
    })
  }

  // —— Wave E (extended / TsukiHime) — only when faster waves found nothing usable ——
  const waveE = hostsInWave(hosts, 'E')
  if (!hasAcceptable && waveE.length) {
    for (let i = 0; i < waveE.length; i++) {
      if (serial && i > 0 && requestGapMs) await sleep(requestGapMs)
      const host = waveE[i]
      const v = await timedFetchHost(host, () => fetchHost(host, target, hostCtx), hostTimeoutMs)
      recordWave('E', v)
    }
  } else if (waveE.length) {
    waves.push({
      wave: 'E',
      host: waveE.join('|'),
      ok: true,
      count: 0,
      skipped: 'has_acceptable'
    })
  }

  // Single final rank/pick after all scheduled waves (+ rematch)
  const pick = await pickAcceptableRelease(items, target, seasonalSettings, ledgerOpts)

  if (timedOutHosts.length) {
    console.warn(`[cascade] timed out: ${timedOutHosts.join(', ')} (timeout=${hostTimeoutMs}ms)`)
  }

  const missingAnidbEid = !target.anidbEid && !!target.anilistId
  const idPrimarySkipped = skipped.filter((s) =>
    (s.host === 'animetosho' && s.reason === 'missing_eid') ||
    (s.host === 'seadex' && s.reason === 'missing_alid')
  )

  return {
    ...pick,
    items,
    debug: {
      nsfwMode,
      hostsScheduled: hosts,
      hostsSkipped: skipped,
      waves,
      timings,
      timedOutHosts: [...new Set(timedOutHosts)],
      hostTimeoutMs,
      itemCount: items.length,
      ladder,
      preferDelivery,
      pickKind: pick.ok ? (pick.kind || pick.pick?.winner?.kind || 'torrent') : null,
      queryHits: queryHitLog.slice(),
      missingAnidbEid,
      idPrimarySkipped,
      serial
    }
  }
}

/**
 * Query Newznab with info_hash= for dead torrent hashes not yet covered by an NZB candidate.
 * @param {import('./types.js').NyaaItem[]} items
 * @param {import('./nsfwHosts.js').HostId[]} hosts
 * @param {any} usenet
 * @param {any[]} waves
 * @param {string} phase
 * @param {{ serial?: boolean, requestGapMs?: number }} [opts]
 */
async function rematchDeadHashes (items, hosts, usenet, waves, phase, opts = {}) {
  const indexers = /** @type {('amenzb'|'aninzb')[]} */ ([])
  if (hosts.includes('amenzb')) indexers.push('amenzb')
  if (hosts.includes('aninzb')) indexers.push('aninzb')
  if (!indexers.length) return items

  const hashes = collectDeadTorrentHashes(items)
  if (!hashes.length) {
    waves.push({ wave: 'rematch', phase, host: 'newznab', ok: true, count: 0, skipped: 'no_dead_hashes' })
    return items
  }

  /** @type {import('./types.js').NyaaItem[]} */
  let merged = items
  let total = 0
  const serial = !!opts.serial
  const requestGapMs = Math.max(0, Number(opts.requestGapMs) || 0)

  /** @param {string} hash @param {'amenzb'|'aninzb'} indexer */
  async function lookupOne (hash, indexer) {
    try {
      const res = await SEASONAL.searchNewznab({
        indexer,
        apikey: usenet.amenzbApiKey,
        infoHash: hash
      })
      if (res?.code === 100) {
        return { indexer, hash, ok: false, count: 0, error: res.error || 'error 100', items: [] }
      }
      const rows = (res?.items || []).map((it) => ({
        ...it,
        kind: 'nzb',
        host: indexer,
        infoHash: String(it.infoHash || hash).toLowerCase(),
        // Preserve trust when rematching a curated / known hash
        trusted: true
      }))
      return { indexer, hash, ok: true, count: rows.length, items: rows }
    } catch (e) {
      return { indexer, hash, ok: false, count: 0, error: e?.message || String(e), items: [] }
    }
  }

  if (serial) {
    let first = true
    for (const hash of hashes) {
      for (const indexer of indexers) {
        if (!first && requestGapMs) await sleep(requestGapMs)
        first = false
        const v = await lookupOne(hash, indexer)
        total += v.count || 0
        merged = mergeByHash(merged, v.items || [])
      }
    }
  } else {
    const jobs = hashes.flatMap((hash) =>
      indexers.map((indexer) => lookupOne(hash, indexer))
    )
    const results = await Promise.allSettled(jobs)
    for (const r of results) {
      const v = r.status === 'fulfilled'
        ? r.value
        : { indexer: '?', hash: '?', ok: false, count: 0, items: [], error: String(r.reason) }
      total += v.count || 0
      merged = mergeByHash(merged, v.items || [])
    }
  }

  waves.push({
    wave: 'rematch',
    phase,
    host: indexers.join('|'),
    ok: true,
    count: total,
    hashes: hashes.length
  })
  debug(`info_hash rematch phase=${phase} hashes=${hashes.length} nzb=${total}`)
  return merged
}

/**
 * @param {import('./nsfwHosts.js').HostId} host
 * @param {import('./types.js').GrabTarget} target
 * @param {any} ctx
 */
async function fetchHost (host, target, ctx) {
  switch (host) {
    case 'seadex':
      return fetchSeadexAsItems(target.anilistId, ctx.ep || target.nextEpisode)
    case 'animetosho': {
      const res = await SEASONAL.searchAnimetosho({ eid: target.anidbEid })
      return res?.items || []
    }
    case 'tsukihime': {
      let res = await SEASONAL.searchTsukihime({
        anilistId: target.anilistId,
        episode: ctx.ep || target.nextEpisode,
        adult: ctx.nsfwMode !== 'sfw'
      })
      if ((!res?.items?.length) && target.anidbAid) {
        res = await SEASONAL.searchTsukihime({
          anidbAid: target.anidbAid,
          episode: ctx.ep || target.nextEpisode,
          adult: ctx.nsfwMode !== 'sfw'
        })
      }
      return res?.items || []
    }
    case 'nyaa':
      return fetchTracker(target, ctx, { domain: 'nyaa.si', category: '1_2' })
    case 'sukebei':
      return fetchTracker(target, ctx, { domain: 'sukebei.nyaa.si', category: '1_1' })
    case 'amenzb': {
      const res = await SEASONAL.searchNewznab({
        indexer: 'amenzb',
        apikey: ctx.usenet.amenzbApiKey,
        animeId: target.anidbAid,
        q: titleQuery(target),
        cat: ctx.nsfwMode !== 'sfw' ? 'Hentai' : undefined
      })
      if (res?.code === 100 || /error 100|IP not pinned/i.test(res?.error || '')) {
        const err = new Error(res.error || 'ameNZB API key invalid or IP not pinned')
        err.code = 100
        throw err
      }
      return res?.items || []
    }
    case 'aninzb':
      return (await SEASONAL.searchNewznab({
        indexer: 'aninzb',
        animeId: target.anidbAid,
        q: titleQuery(target),
        cat: ctx.nsfwMode !== 'sfw' ? 'Hentai' : undefined
      }))?.items || []
    default:
      return []
  }
}

async function fetchSeadexAsItems (anilistId, episode) {
  try {
    const torrents = await fetchSeadexTorrents(anilistId)
    const wantEp = Number(episode)
    return (torrents || []).map((t) => {
      const title = pickSeadexFileTitle(t.files, wantEp) ||
        `${t.releaseGroup || 'SeaDex'} ${t.infoHash}`
      return {
        title,
        link: t.url || (t.infoHash ? `magnet:?xt=urn:btih:${t.infoHash}` : ''),
        guid: t.infoHash || t.url,
        pubDate: t.created || '',
        seeders: 0,
        trusted: true,
        remake: false,
        infoHash: String(t.infoHash || '').toLowerCase(),
        size: '',
        kind: 'torrent',
        host: 'seadex',
        seadex: true,
        seadexBest: !!t.isBest,
        releaseGroup: t.releaseGroup || ''
      }
    })
  } catch (e) {
    debug('seadex failed', e)
    return []
  }
}

/**
 * Prefer a file whose name contains the target episode; else first file / batch name.
 * @param {{ name: string, length: number }[]} files
 * @param {number} wantEp
 */
function pickSeadexFileTitle (files, wantEp) {
  const list = Array.isArray(files) ? files : []
  if (!list.length) return ''
  if (Number.isFinite(wantEp)) {
    const padded = String(wantEp).padStart(2, '0')
    const hit = list.find((f) => {
      const n = String(f?.name || '')
      return new RegExp(`(?:^|[^0-9])0*${wantEp}(?:[^0-9]|$)`).test(n) ||
        n.includes(`E${padded}`) ||
        n.includes(` ${padded} `) ||
        n.includes(`-${padded}.`) ||
        n.includes(`_${padded}_`)
    })
    if (hit?.name) return hit.name
  }
  return list[0]?.name || ''
}

function titleQuery (target) {
  return (target.searchQueries?.[0] || target.titles?.[0] || target.displayTitle || '').trim()
}

/**
 * @param {import('./types.js').GrabTarget} target
 * @param {any} ctx
 * @param {{ domain: string, category: string }} trackerOpts
 * @returns {Promise<import('./types.js').NyaaItem[]>}
 */
/**
 * Nyaa/Sukebei: cheap title wave first (2–3 queries), expand synonym×forms only if
 * nothing acceptable — maximum coverage without always spamming RSS.
 * @param {import('./types.js').GrabTarget} target
 * @param {any} ctx
 * @param {{ domain: string, category: string }} trackerOpts
 * @returns {Promise<import('./types.js').NyaaItem[]>}
 */
async function fetchTracker (target, ctx, trackerOpts) {
  const cheapMax = Math.max(1, Math.min(Number(ctx.maxQueries) || 3, 4))
  const expandMax = Math.max(cheapMax, Math.min(Number(ctx.expandMaxQueries) || 10, 14))
  const cheap = buildCheapSearchQueries(target, ctx.seasonalSettings, { maxQueries: cheapMax })
  const mergeAll = ctx.mergeAllQueries !== false

  /**
   * @param {import('./simpleSearchQueries.js').SimpleQuerySpec[]} specs
   * @returns {Promise<{ merged: import('./types.js').NyaaItem[], queryHits: Array<{ q: string, role: string, count: number }> }>}
   */
  const runSpecs = async (specs) => {
    /** @type {import('./types.js').NyaaItem[]} */
    let merged = []
    /** @type {Array<{ q: string, role: string, count: number }>} */
    const queryHits = []
    if (!specs.length) return { merged, queryHits }

    if (ctx.serial) {
      const gap = Math.max(0, Number(ctx.requestGapMs) || 0)
      for (let i = 0; i < specs.length; i++) {
        if (i > 0 && gap) await sleep(gap)
        const spec = specs[i]
        try {
          const r = await SEASONAL.searchNyaa(spec.q, trackerOpts)
          const hit = Array.isArray(r) ? r : (r?.ok !== false ? r?.items : null)
          const count = hit?.length || 0
          if (count) console.log(`[cascade] nyaa hit q="${spec.q}" role=${spec.role} wave=${spec.wave || '-'} → ${count}`)
          else debug(`nyaa miss q="${spec.q}" role=${spec.role} wave=${spec.wave || '-'}`)
          queryHits.push({ q: spec.q, role: spec.role, count })
          if (hit?.length) merged = mergeByHash(merged, hit)
        } catch (e) {
          debug('searchNyaa failed', spec.q, e)
          queryHits.push({ q: spec.q, role: spec.role, count: 0 })
        }
      }
    } else {
      const results = await Promise.all(
        specs.map(async (spec) => {
          try {
            const r = await SEASONAL.searchNyaa(spec.q, trackerOpts)
            const hit = Array.isArray(r) ? r : (r?.ok !== false ? r?.items : null)
            const count = hit?.length || 0
            if (count) console.log(`[cascade] nyaa hit q="${spec.q}" role=${spec.role} wave=${spec.wave || '-'} → ${count}`)
            else debug(`nyaa miss q="${spec.q}" role=${spec.role} wave=${spec.wave || '-'}`)
            return { spec, items: hit || [], count }
          } catch (e) {
            debug('searchNyaa failed', spec.q, e)
            return { spec, items: [], count: 0 }
          }
        })
      )
      for (const row of results) {
        queryHits.push({ q: row.spec.q, role: row.spec.role, count: row.count })
        if (row.items.length) merged = mergeByHash(merged, row.items)
      }
    }
    return { merged, queryHits }
  }

  if (!mergeAll) {
    const queries = cheap.map((s) => s.q)
    const res = await SEASONAL.searchNyaaFirstHit?.(queries, trackerOpts)
    if (res?.items?.length) return res.items
    for (const q of queries) {
      const r = await SEASONAL.searchNyaa(q, trackerOpts)
      if (r?.ok !== false && r?.items?.length) return r.items
      if (Array.isArray(r) && r.length) return r
    }
    // Fall through to expand if first-hit path empty
  }

  debug('nyaa cheap wave', cheap.map((s) => s.q))
  const cheapRun = await runSpecs(cheap)
  /** @type {import('./types.js').NyaaItem[]} */
  let merged = cheapRun.merged
  /** @type {Array<{ q: string, role: string, count: number }>} */
  const queryHits = [...cheapRun.queryHits]

  const ledgerOpts = { ...(ctx.ledger || {}) }
  const softSettings = {
    ...(ctx.seasonalSettings || {}),
    allowUntrustedDownloads: true
  }
  let acceptable = await hasAcceptableRelease(merged, target, softSettings, ledgerOpts)

  if (!acceptable) {
    const expand = buildExpandSearchQueries(target, ctx.seasonalSettings, {
      maxQueries: expandMax,
      excludeQs: cheap.map((s) => s.q)
    })
    if (expand.length) {
      debug('nyaa expand wave', expand.map((s) => s.q))
      console.log(`[cascade] nyaa expand after cheap miss (+${expand.length} queries)`)
      const expandRun = await runSpecs(expand)
      merged = mergeByHash(merged, expandRun.merged)
      queryHits.push(...expandRun.queryHits)
    }
  }

  if (ctx.queryHitLog && Array.isArray(ctx.queryHitLog)) {
    ctx.queryHitLog.push(...queryHits)
  }
  return merged
}

