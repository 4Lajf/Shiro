/**
 * AutoGrab → Shiru notification bridge (grab complete / foreign-only miss).
 * Air reminders stay on stock animeschedule / Interface → releasesNotify.
 */
import { queueNotification } from '@/modules/notification/manager.js'
import { cache } from '@/modules/cache.js'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { getSeasonalSettings } from '../settings.js'
import { inQuietHours } from './filters.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:notify')

/** @type {Set<string>} */
const notifiedReady = new Set()
/** @type {Set<string>} */
const notifiedForeign = new Set()

/**
 * @param {number} anilistId
 * @returns {Promise<{ media: any, title: string, cover: string | undefined }>}
 */
async function mediaBits (anilistId, displayTitle, coverHint) {
  let media = cache.getMedia(anilistId)
  if (!media?.id) {
    try { media = await cache.requestMedia(anilistId) } catch (_) {}
  }
  const title = displayTitle
    || anilistClient.title(media)
    || media?.title?.userPreferred
    || `#${anilistId}`
  const cover = coverHint || media?.coverImage?.medium
  return { media, title, cover }
}

/**
 * Bound a notify-dedupe set so long sessions cannot grow without limit.
 * @param {Set<string>} set
 * @param {string} key
 */
function rememberNotifyKey (set, key) {
  if (set.has(key)) return false
  set.add(key)
  if (set.size > 400) {
    const drop = [...set].slice(0, 100)
    for (const k of drop) set.delete(k)
  }
  return true
}

/**
 * @param {import('./types.js').GrabEvent} ev
 * @param {{ force?: boolean }} [opts]
 */
export async function notifyGrabReady (ev, opts = {}) {
  if (!ev?.anilistId || ev.episode == null) return
  const settings = getSeasonalSettings()
  if (settings.grabNotify === false) return
  if (!opts.force && inQuietHours(Date.now(), settings.quietHours)) {
    debug('skip notify (quiet hours)', ev.anilistId, ev.episode)
    return
  }

  const key = `${ev.anilistId}:${ev.episode}:${ev.hash || ''}`
  if (!rememberNotifyKey(notifiedReady, key)) return

  const { media, title, cover } = await mediaBits(ev.anilistId, ev.displayTitle, ev.cover)
  const link = ev.link || (ev.hash ? `magnet:?xt=urn:btih:${ev.hash}` : '')

  queueNotification({
    id: ev.anilistId,
    title,
    message: `Episode ${ev.episode} is ready to watch${ev.group ? ` · ${ev.group}` : ''}`,
    icon: cover,
    iconXL: media?.coverImage?.extraLarge || cover,
    heroImg: media?.bannerImage,
    episode: ev.episode,
    timestamp: Math.floor(Date.now() / 1000),
    format: media?.format,
    click_action: 'TORRENT',
    hash: ev.hash,
    magnet: link,
    button: [
      { text: 'Watch Now', activation: link ? `shiru://torrent/${link}` : `shiru://anime/${ev.anilistId}` },
      { text: 'View Anime', activation: `shiru://anime/${ev.anilistId}` }
    ],
    activation: {
      type: 'protocol',
      launch: `shiru://anime/${ev.anilistId}`
    }
  })
  debug('queued grab-ready notify', key)
}

/**
 * AutoGrab found matching releases, but every one is non-English / RAW.
 *
 * Never downloads them — notifies once per episode so the miss is not silent, and the
 * user can open the modal's foreign fold and decide.
 *
 * @param {{
 *   anilistId: number,
 *   episode: number,
 *   displayTitle?: string,
 *   cover?: string,
 *   languageLabel?: string,
 *   sampleTitle?: string,
 *   count?: number
 * }} ev
 * @param {{ force?: boolean }} [opts]
 */
export async function notifyForeignOnly (ev, opts = {}) {
  if (!ev?.anilistId || ev.episode == null) return
  const settings = getSeasonalSettings()
  if (settings.grabNotify === false) return
  if (!opts.force && inQuietHours(Date.now(), settings.quietHours)) {
    debug('skip foreign notify (quiet hours)', ev.anilistId, ev.episode)
    return
  }

  const key = `${ev.anilistId}:${ev.episode}`
  if (!rememberNotifyKey(notifiedForeign, key)) return

  const { media, title, cover } = await mediaBits(ev.anilistId, ev.displayTitle, ev.cover)
  const lang = ev.languageLabel || 'Non-English / RAW'
  const n = Number(ev.count) > 1 ? Number(ev.count) : 1
  const countBit = n > 1 ? `${n} releases` : 'a release'
  queueNotification({
    id: ev.anilistId,
    title,
    message: `Episode ${ev.episode}: ${countBit} found, but only ${lang} — AutoGrab skipped it`,
    icon: cover,
    iconXL: media?.coverImage?.extraLarge || cover,
    heroImg: media?.bannerImage,
    episode: ev.episode,
    timestamp: Math.floor(Date.now() / 1000),
    format: media?.format,
    click_action: 'TORRENT',
    button: [
      { text: 'View Releases', activation: `shiru://search/${ev.anilistId}` },
      { text: 'View Anime', activation: `shiru://anime/${ev.anilistId}` }
    ],
    activation: {
      type: 'protocol',
      launch: `shiru://search/${ev.anilistId}`
    }
  })
  debug('queued foreign-only notify', key, ev.sampleTitle || '')
}

/**
 * Export grab-rules JSON (groups + filters + per-show overrides).
 * @param {import('../types.js').SeasonalSettings} [settings]
 */
export function exportGrabRules (settings = getSeasonalSettings()) {
  return {
    version: 1,
    kind: 'shiru-seasonal-grab-rules',
    exportedAt: new Date().toISOString(),
    groups: [...(settings.groups || [])],
    blacklistGroups: [...(settings.blacklistGroups || [])],
    trustedFirst: settings.trustedFirst !== false,
    allowRemake: !!settings.allowRemake,
    resolution: settings.resolution ?? '1080',
    perShow: { ...(settings.perShow || {}) }
  }
}

/**
 * Validate + normalize imported grab rules.
 * @param {any} raw
 * @returns {{ ok: true, patch: Partial<import('../types.js').SeasonalSettings> } | { ok: false, reason: string }}
 */
export function parseGrabRulesImport (raw) {
  let data = raw
  if (typeof raw === 'string') {
    try { data = JSON.parse(raw) } catch {
      return { ok: false, reason: 'invalid_json' }
    }
  }
  if (!data || typeof data !== 'object') return { ok: false, reason: 'not_object' }
  if (data.kind && data.kind !== 'shiru-seasonal-grab-rules') {
    return { ok: false, reason: 'wrong_kind' }
  }

  /** @type {Partial<import('../types.js').SeasonalSettings>} */
  const patch = {}

  if (Array.isArray(data.groups)) {
    patch.groups = data.groups.map((g) => String(g || '').trim()).filter(Boolean)
  }
  if (Array.isArray(data.blacklistGroups)) {
    patch.blacklistGroups = data.blacklistGroups.map((g) => String(g || '').trim()).filter(Boolean)
  }
  if (typeof data.trustedFirst === 'boolean') patch.trustedFirst = data.trustedFirst
  else if (typeof data.trustedOnly === 'boolean') patch.trustedFirst = true
  if (typeof data.allowRemake === 'boolean') patch.allowRemake = data.allowRemake
  if (data.resolution != null) {
    const r = String(data.resolution)
    if (['2160', '1080', '720', '540', '480', ''].includes(r)) patch.resolution = /** @type {any} */ (r)
  }
  if (data.perShow && typeof data.perShow === 'object') {
    /** @type {Record<number, {
     *   preferredGroup?: string,
     *   enabled?: boolean,
     *   titleOverrides?: string[],
     *   episodeNumbering?: 'seasonal' | 'absolute' | 'offset',
     *   episodeOffset?: number
     * }>} */
    const perShow = {}
    for (const [idRaw, cfg] of Object.entries(data.perShow)) {
      const id = Number(idRaw)
      if (!Number.isFinite(id) || id <= 0 || !cfg || typeof cfg !== 'object') continue
      /** @type {{
       *   preferredGroup?: string,
       *   enabled?: boolean,
       *   titleOverrides?: string[],
       *   episodeNumbering?: 'seasonal' | 'absolute' | 'offset',
       *   episodeOffset?: number
       * }} */
      const entry = {}
      if (cfg.enabled === false) entry.enabled = false
      if (typeof cfg.preferredGroup === 'string' && cfg.preferredGroup.trim()) {
        entry.preferredGroup = cfg.preferredGroup.trim()
      }
      if (Array.isArray(cfg.titleOverrides)) {
        const titles = cfg.titleOverrides.map((s) => String(s || '').trim()).filter(Boolean)
        if (titles.length) entry.titleOverrides = titles
      }
      if (cfg.episodeNumbering === 'seasonal' || cfg.episodeNumbering === 'absolute' || cfg.episodeNumbering === 'offset') {
        entry.episodeNumbering = cfg.episodeNumbering
      }
      const off = Number(cfg.episodeOffset)
      if (Number.isFinite(off)) entry.episodeOffset = off
      if (Object.keys(entry).length) perShow[id] = entry
    }
    patch.perShow = perShow
  }

  if (!Object.keys(patch).length) return { ok: false, reason: 'empty' }
  return { ok: true, patch }
}
