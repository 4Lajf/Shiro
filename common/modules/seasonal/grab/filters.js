import { allowedSearchEpisodes } from './episodeMapping.js'

/**
 * Pure AutoGrab accept/reject filters.
 * @param {import('./types.js').NyaaItem} item
 * @param {{ animeTitle?: string, episodeNumber?: string|number, releaseGroup?: string, videoResolution?: string }} parsed
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} settings
 * @param {{ seenHash?: boolean, claimedEpisode?: boolean }} [ledgerFlags]
 * @returns {{ ok: true } | { ok: false, reason: import('./types.js').SkipReason }}
 */
export function acceptCandidate (item, parsed, target, settings, ledgerFlags = {}) {
  if (target.enabled === false) return { ok: false, reason: 'disabled' }

  const ep = Number(parsed?.episodeNumber)
  const allowed = allowedSearchEpisodes(target)
  if (!Number.isFinite(ep) || !allowed.includes(ep)) {
    return { ok: false, reason: 'wrong_episode' }
  }

  const group = String(parsed?.releaseGroup || '').trim()
  const preferred = target.preferredGroup || settings.perShow?.[target.anilistId]?.preferredGroup
  const blacklisted = (settings.blacklistGroups || []).map((g) => String(g || '').trim().toLowerCase()).filter(Boolean)

  if (preferred) {
    if (group.toLowerCase() !== String(preferred).toLowerCase()) {
      return { ok: false, reason: 'wrong_group' }
    }
  } else {
    if (group && blacklisted.includes(group.toLowerCase())) {
      return { ok: false, reason: 'blacklisted_group' }
    }
    const allowed = (settings.groups || []).map((g) => g.toLowerCase())
    if (allowed.length && (!group || !allowed.includes(group.toLowerCase()))) {
      return { ok: false, reason: 'wrong_group' }
    }
  }

  if (settings.trustedOnly && !item.trusted) return { ok: false, reason: 'not_trusted' }
  if (!settings.allowRemake && item.remake) return { ok: false, reason: 'remake' }

  const wantRes = target.resolution || settings.resolution
  if (wantRes) {
    const got = String(parsed?.videoResolution || item.title || '')
    if (!got.includes(String(wantRes)) && !got.includes(`${wantRes}p`)) {
      return { ok: false, reason: 'wrong_resolution' }
    }
  }

  if (ledgerFlags.seenHash || ledgerFlags.claimedEpisode) {
    return { ok: false, reason: 'duplicate' }
  }

  return { ok: true }
}

/**
 * Fansub group priority ladder — earlier entries win.
 * Per-show preferredGroup is exclusive; otherwise settings.groups order is tried top→bottom.
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} settings
 * @returns {(string | null)[]}
 */
export function groupLadder (target, settings) {
  const preferred = target.preferredGroup || settings.perShow?.[target.anilistId]?.preferredGroup
  if (preferred) return [String(preferred)]
  const blocked = new Set((settings.blacklistGroups || []).map((g) => String(g || '').trim().toLowerCase()).filter(Boolean))
  const groups = (settings.groups || [])
    .map((g) => String(g || '').trim())
    .filter(Boolean)
    .filter((g) => !blocked.has(g.toLowerCase()))
  if (!groups.length) return [null]
  return groups
}

/**
 * Resolution fallback ladder: try preferred, then next lower common tiers.
 * @param {string} [preferred]
 * @returns {string[]}
 */
export function resolutionLadder (preferred) {
  const order = ['2160', '1080', '720', '540', '480', '']
  if (!preferred) return ['']
  const i = order.indexOf(String(preferred))
  if (i < 0) return [String(preferred), '']
  return order.slice(i)
}

/**
 * @param {Date | number} [now]
 * @param {{ start: string, end: string } | null | undefined} quietHours
 * @returns {boolean}
 */
export function inQuietHours (now = Date.now(), quietHours) {
  if (!quietHours?.start || !quietHours?.end) return false
  const d = new Date(now)
  const cur = d.getHours() * 60 + d.getMinutes()
  const [sh, sm] = quietHours.start.split(':').map(Number)
  const [eh, em] = quietHours.end.split(':').map(Number)
  if (![sh, sm, eh, em].every(Number.isFinite)) return false
  const start = sh * 60 + sm
  const end = eh * 60 + em
  if (start === end) return false
  if (start < end) return cur >= start && cur < end
  // overnight e.g. 22:00–06:00 wraps
  return cur >= start || cur < end
}
