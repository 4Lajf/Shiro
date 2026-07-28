import { allowedSearchEpisodes } from './episodeMapping.js'
import { matchesPreferredResolution } from './releaseQuality.js'

/**
 * OVA/ONA/OAD / Bonus Stage lines must not satisfy a TV episode grab.
 * Anitomy often parses "OVA1" / "OVA 01" as episodeNumber 1.
 * @param {string} title
 */
export function isOvaOrSpecialReleaseTitle (title) {
  const t = String(title || '')
  if (/\bBonus\s+Stage\b/i.test(t)) return true
  if (/\b(?:OVA|ONA|OAD)\s*-?\s*\d+/i.test(t)) return true
  if (/\b(?:OVA|ONA|OAD)\d+/i.test(t)) return true
  if (/\bS\d{1,2}\s*-\s*OVA\d*/i.test(t)) return true
  if (/\bSpecials?\s*-?\s*\d+/i.test(t)) return true
  return false
}

/**
 * Whether AutoGrab may accept untrusted Nyaa torrents for this target.
 * Per-show `allowUntrusted` overrides the global `allowUntrustedDownloads` flag.
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} settings
 * @returns {boolean}
 */
export function allowsUntrustedDownloads (target, settings) {
  const per = settings.perShow?.[target.anilistId]
  if (per && typeof per.allowUntrusted === 'boolean') return per.allowUntrusted
  return !!settings.allowUntrustedDownloads
}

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

  // TV episode grabs: OVA1 / Bonus Stage must not count as ep 01
  if (isOvaOrSpecialReleaseTitle(item?.title || item?.name || '')) {
    return { ok: false, reason: 'wrong_episode' }
  }

  const ep = Number(parsed?.episodeNumber)
  const allowed = allowedSearchEpisodes(target)
  if (!Number.isFinite(ep) || !allowed.includes(ep)) {
    return { ok: false, reason: 'wrong_episode' }
  }

  // Preferred groups are soft (ranked via preferenceRank); blacklist stays hard.
  // Per-show preferredGroup overrides blacklist for that show.
  const group = String(parsed?.releaseGroup || '').trim()
  const preferred = target.preferredGroup || settings.perShow?.[target.anilistId]?.preferredGroup
  const blacklisted = (settings.blacklistGroups || []).map((g) => String(g || '').trim().toLowerCase()).filter(Boolean)
  const preferredLc = preferred ? String(preferred).toLowerCase() : ''
  if (group && blacklisted.includes(group.toLowerCase()) && group.toLowerCase() !== preferredLc) {
    return { ok: false, reason: 'blacklisted_group' }
  }

  if (!settings.allowRemake && item.remake) return { ok: false, reason: 'remake' }

  // NZB / Usenet hits are not Nyaa-trusted flags — skip this gate for them.
  if (item.kind !== 'nzb' && !item.trusted && !allowsUntrustedDownloads(target, settings)) {
    return { ok: false, reason: 'not_trusted' }
  }

  const wantRes = target.resolution || settings.resolution
  if (wantRes && !matchesPreferredResolution(item.title, parsed, wantRes)) {
    return { ok: false, reason: 'wrong_resolution' }
  }

  if (ledgerFlags.seenHash || ledgerFlags.claimedEpisode) {
    return { ok: false, reason: 'duplicate' }
  }

  return { ok: true }
}

/**
 * Preferred fansub set — membership only (order does not affect ranking).
 * Per-show preferredGroup is included when set. Empty → `[null]` (any group equal).
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} settings
 * @returns {(string | null)[]}
 */
export function groupLadder (target, settings) {
  const preferred = target.preferredGroup || settings.perShow?.[target.anilistId]?.preferredGroup
  const blocked = new Set((settings.blacklistGroups || []).map((g) => String(g || '').trim().toLowerCase()).filter(Boolean))
  const fromSettings = (settings.groups || [])
    .map((g) => String(g || '').trim())
    .filter(Boolean)
    .filter((g) => !blocked.has(g.toLowerCase()))
  if (preferred) {
    const pref = String(preferred).trim()
    const rest = fromSettings.filter((g) => g.toLowerCase() !== pref.toLowerCase())
    // Per-show preferred listed first for search hints only — ranking treats all as equal
    return [pref, ...rest]
  }
  if (!fromSettings.length) return [null]
  return fromSettings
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
