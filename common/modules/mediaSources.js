/**
 * Pure helpers for:
 * 1. Release modal server/source selection & clear live "fetching from <server>" status.
 * 2. Media & episode source availability indicators (connected NAS/PC, saved offline, on this device).
 *
 * Zero browser/Electron imports so plain-Node selftests cover it directly.
 */

export const MODAL_SOURCES_STORAGE_KEY = 'shiru.modalSelectedSources'

/**
 * Extract a clean display host (no credentials, query, or path) from an HTTP(S) URL.
 * @param {unknown} raw
 * @returns {string}
 */
export function hostLabelFromUrl (raw) {
  const text = String(raw || '').trim()
  if (!text) return ''
  try {
    const u = new URL(text)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
    return u.host || u.hostname || ''
  } catch {
    return ''
  }
}

/**
 * Truncate a source label to fit a compact button or badge without wrapping.
 * @param {string} label
 * @param {number} [maxLen]
 * @returns {string}
 */
export function compactSourceLabel (label, maxLen = 18) {
  const clean = String(label || '').trim()
  if (!clean) return ''
  if (clean.length <= maxLen) return clean
  return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`
}

/**
 * Build the list of selectable servers/sources for the release modal.
 *
 * @param {{
 *   remote?: { enabled?: boolean, label?: string, url?: string, hasEpisode?: boolean, status?: string } | null,
 *   shiru?: { enabled?: boolean, url?: string, label?: string } | null,
 *   extensions?: Array<{ key: string, name?: string, enabled?: boolean, isLocalIndex?: boolean, localIndexUrl?: string }> | null
 * }} input
 * @returns {Array<{
 *   id: string,
 *   kind: 'remote' | 'index' | 'extension',
 *   label: string,
 *   detail: string,
 *   key?: string,
 *   hasEpisode?: boolean,
 *   status?: string
 * }>}
 */
export function buildModalServerOptions ({ remote = null, shiru = null, extensions = [] } = {}) {
  const out = []

  if (remote?.enabled) {
    const label = String(remote.label || 'PC').trim() || 'PC'
    const host = hostLabelFromUrl(remote.url)
    const detail = remote.hasEpisode
      ? 'Saved here'
      : (remote.status === 'away'
          ? 'Not on Wi-Fi'
          : (remote.status === 'error' ? 'Unreachable' : (host || 'Remote server')))
    out.push({
      id: 'remote',
      kind: 'remote',
      label,
      detail,
      hasEpisode: Boolean(remote.hasEpisode),
      status: String(remote.status || '')
    })
  }

  if (shiru?.enabled) {
    const host = hostLabelFromUrl(shiru.url)
    const label = String(shiru.label || '').trim() || (host ? `Shiru (${host})` : 'Shiru Index')
    out.push({
      id: 'shiru',
      kind: 'index',
      label,
      detail: host || 'Release index'
    })
  }

  for (const ext of extensions || []) {
    if (!ext?.key || ext.enabled === false) continue
    const label = String(ext.name || ext.key).trim()
    const host = hostLabelFromUrl(ext.localIndexUrl)
    const detail = ext.isLocalIndex
      ? (host ? `Local index · ${host}` : 'Local index')
      : 'Extension'
    out.push({
      id: `ext:${ext.key}`,
      kind: 'extension',
      key: ext.key,
      label,
      detail
    })
  }

  return out
}

/**
 * Resolve the active source IDs against the currently available options.
 * Defaults to all available options when no saved choice applies.
 *
 * @param {Array<{ id: string }>} options
 * @param {string[] | null | undefined} preferredIds
 * @returns {string[]}
 */
export function resolveSelectedSourceIds (options = [], preferredIds = null) {
  const available = (options || []).map((o) => o.id)
  if (!available.length) return []
  if (!Array.isArray(preferredIds) || !preferredIds.length) return available
  const allowed = new Set(preferredIds.map(String))
  const intersection = available.filter((id) => allowed.has(id))
  return intersection.length ? intersection : available
}

/**
 * Toggle one source ID in the modal's selection.
 * Never allows deselecting the very last remaining source.
 *
 * @param {Array<{ id: string }>} options
 * @param {string[]} selectedIds
 * @param {string} targetId
 * @returns {{ selectedIds: string[], blockedLast: boolean }}
 */
export function toggleSourceId (options = [], selectedIds = [], targetId = '') {
  const current = resolveSelectedSourceIds(options, selectedIds)
  if (!targetId || !options.some((o) => o.id === targetId)) {
    return { selectedIds: current, blockedLast: false }
  }
  const set = new Set(current)
  if (set.has(targetId)) {
    if (set.size <= 1) return { selectedIds: current, blockedLast: true }
    set.delete(targetId)
  } else {
    set.add(targetId)
  }
  return {
    selectedIds: options.map((o) => o.id).filter((id) => set.has(id)),
    blockedLast: false
  }
}

/**
 * Concise single-line label for the modal toolbar's server/source picker button.
 *
 * @param {Array<{ id: string, label: string }>} options
 * @param {string[]} selectedIds
 * @returns {string}
 */
export function formatSourceTriggerLabel (options = [], selectedIds = []) {
  if (!options.length) return 'No sources'
  const active = options.filter((o) => selectedIds.includes(o.id))
  const list = active.length ? active : options
  if (list.length === 1) return compactSourceLabel(list[0].label, 18)
  if (list.length === options.length) return `All (${list.length})`
  return `${list.length} / ${options.length} sources`
}

/**
 * Plain-language line describing which server(s) are currently fetching.
 *
 * @param {Array<{ id: string, label: string, kind: string }>} options
 * @param {string[]} fetchingIds
 * @returns {string}
 */
export function formatFetchingServers (options = [], fetchingIds = []) {
  const active = options.filter((o) => fetchingIds.includes(o.id))
  if (!active.length) return ''
  const names = active.map((o) => o.label)
  if (names.length === 1) return `Fetching from ${names[0]}…`
  if (names.length === 2) return `Fetching from ${names[0]} and ${names[1]}…`
  return `Fetching from ${names[0]}, ${names[1]} + ${names.length - 2} more…`
}

/**
 * Convert a saved remote episode entry into a TorrentCard-compatible row for the release modal.
 *
 * @param {any} remoteEp
 * @param {{ serverLabel?: string, serverUrl?: string, episode?: number }} [opts]
 * @returns {any | null}
 */
export function remoteEpisodeToModalRow (remoteEp, { serverLabel = 'PC', serverUrl = '', episode = null } = {}) {
  if (!remoteEp || !remoteEp.id) return null
  const label = String(serverLabel || 'PC').trim() || 'PC'
  const fileName = String(remoteEp.name || (episode != null ? `Episode ${episode}` : 'Saved episode')).trim()
  const mtime = Number(remoteEp.mtime)
  const date = Number.isFinite(mtime) && mtime > 0 ? new Date(mtime) : null
  const size = Number(remoteEp.size) > 0 ? Number(remoteEp.size) : null
  const host = hostLabelFromUrl(serverUrl)
  return {
    key: `remote:${remoteEp.id}`,
    copyKey: null,
    title: fileName,
    hash: '',
    infoHash: '',
    kind: 'remote',
    link: '',
    nzbUrl: '',
    size,
    seeders: null,
    leechers: null,
    downloads: null,
    date,
    dateKnown: Boolean(date),
    batch: false,
    remoteEpisode: remoteEp,
    source: {
      managed: true,
      remote: true,
      name: label,
      serverLabel: label,
      serverUrl: host
    },
    parseObject: {
      release_group: label,
      file_name: fileName,
      ...(episode != null ? { episode_number: Number(episode) } : {})
    },
    served: {
      cardType: 'default',
      crown: null,
      groupName: label,
      displayName: fileName,
      labels: [
        { text: 'Saved', cls: 'chip-good', title: `Stream saved file directly from ${label}${host ? ` (${host})` : ''}` }
      ],
      terms: [],
      packSize: null,
      seedTier: null,
      showSeeders: false,
      sectionLabel: '',
      scoreBreakdown: { rows: [], total: 0 },
      tried: false
    }
  }
}

/**
 * Check whether a remote episode entry covers a given episode number (exact or multi-episode span).
 * @param {any} entry
 * @param {number} episode
 * @returns {boolean}
 */
function remoteEntryCoversEpisode (entry, episode) {
  const ep = Number(episode)
  if (!entry || !Number.isFinite(ep) || ep < 0) return false
  if (Number(entry.episode) === ep) return true
  const first = Number(entry.span?.first)
  const last = Number(entry.span?.last)
  return Number.isFinite(first) && Number.isFinite(last) && ep >= first && ep <= last
}

/**
 * Count distinct episode numbers covered by a list of remote episode entries.
 * @param {Array<any>} remoteEpisodes
 * @returns {number}
 */
function countRemoteEpisodes (remoteEpisodes) {
  if (!Array.isArray(remoteEpisodes) || !remoteEpisodes.length) return 0
  const set = new Set()
  for (const e of remoteEpisodes) {
    if (!e) continue
    const first = Number(e.span?.first)
    const last = Number(e.span?.last)
    if (Number.isFinite(first) && Number.isFinite(last) && last >= first && last - first <= 500) {
      for (let n = first; n <= last; n++) set.add(n)
    } else if (Number.isFinite(Number(e.episode))) {
      set.add(Number(e.episode))
    }
  }
  return set.size
}

/**
 * Summarize where a show (or a specific episode) is already available across:
 * - Connected remote media server / NAS
 * - Saved offline copies on this device
 * - Local disk / downloaded torrents on this device
 *
 * @param {{
 *   remoteEnabled?: boolean,
 *   remoteLabel?: string,
 *   remoteEpisodes?: Array<any> | null,
 *   offlineEpisodes?: Set<number> | Array<number> | null,
 *   localEpisodes?: Set<number> | Array<number> | null,
 *   episode?: number | null,
 *   includeLocal?: boolean
 * }} input
 * @returns {{
 *   kind: 'remote' | 'offline' | 'local' | null,
 *   label: string,
 *   shortLabel: string,
 *   tooltip: string,
 *   hasRemote: boolean,
 *   hasOffline: boolean,
 *   hasLocal: boolean,
 *   remoteCount: number,
 *   offlineCount: number,
 *   localCount: number
 * }}
 */
export function summarizeMediaAvailability ({
  remoteEnabled = false,
  remoteLabel = 'PC',
  remoteEpisodes = null,
  offlineEpisodes = null,
  localEpisodes = null,
  episode = null,
  includeLocal = true
} = {}) {
  const cleanRemoteLabel = String(remoteLabel || 'PC').trim() || 'PC'
  const shortRemote = compactSourceLabel(cleanRemoteLabel, 12)
  const offlineSet = offlineEpisodes instanceof Set
    ? offlineEpisodes
    : new Set((Array.isArray(offlineEpisodes) ? offlineEpisodes : []).map(Number).filter((n) => Number.isFinite(n) && n >= 0))
  const localSet = localEpisodes instanceof Set
    ? localEpisodes
    : new Set((Array.isArray(localEpisodes) ? localEpisodes : []).map(Number).filter((n) => Number.isFinite(n) && n >= 0))

  const epNum = episode != null && Number.isFinite(Number(episode)) ? Number(episode) : null

  if (epNum != null) {
    const hasOffline = offlineSet.has(epNum)
    const hasRemote = Boolean(remoteEnabled && Array.isArray(remoteEpisodes) && remoteEpisodes.some((e) => remoteEntryCoversEpisode(e, epNum)))
    const hasLocal = includeLocal && localSet.has(epNum)

    const parts = []
    if (hasOffline) parts.push('Saved offline on this device')
    if (hasLocal) parts.push('On this device')
    if (hasRemote) parts.push(`Saved on ${cleanRemoteLabel}`)

    if (hasOffline) {
      return {
        kind: 'offline',
        label: 'Offline',
        shortLabel: 'Offline',
        tooltip: parts.join(' · '),
        hasRemote,
        hasOffline,
        hasLocal,
        remoteCount: hasRemote ? 1 : 0,
        offlineCount: 1,
        localCount: hasLocal ? 1 : 0
      }
    }
    if (hasRemote) {
      return {
        kind: 'remote',
        label: shortRemote,
        shortLabel: shortRemote,
        tooltip: parts.join(' · '),
        hasRemote,
        hasOffline,
        hasLocal,
        remoteCount: 1,
        offlineCount: 0,
        localCount: hasLocal ? 1 : 0
      }
    }
    if (hasLocal) {
      return {
        kind: 'local',
        label: 'Local',
        shortLabel: 'Local',
        tooltip: parts.join(' · '),
        hasRemote,
        hasOffline,
        hasLocal,
        remoteCount: 0,
        offlineCount: 0,
        localCount: 1
      }
    }
    return {
      kind: null,
      label: '',
      shortLabel: '',
      tooltip: '',
      hasRemote: false,
      hasOffline: false,
      hasLocal: false,
      remoteCount: 0,
      offlineCount: 0,
      localCount: 0
    }
  }

  // Show-level summary
  const remoteCount = remoteEnabled ? countRemoteEpisodes(remoteEpisodes) : 0
  const offlineCount = offlineSet.size
  const localCount = includeLocal ? localSet.size : 0

  const hasRemote = remoteCount > 0
  const hasOffline = offlineCount > 0
  const hasLocal = localCount > 0

  const parts = []
  if (hasRemote) parts.push(`${remoteCount} episode${remoteCount === 1 ? '' : 's'} on ${cleanRemoteLabel}`)
  if (hasOffline) parts.push(`${offlineCount} saved offline`)
  if (hasLocal) parts.push(`${localCount} on this device`)
  const tooltip = parts.join(' · ')

  if (hasRemote) {
    return {
      kind: 'remote',
      label: remoteCount > 1 ? `${shortRemote} · ${remoteCount}` : shortRemote,
      shortLabel: shortRemote,
      tooltip,
      hasRemote,
      hasOffline,
      hasLocal,
      remoteCount,
      offlineCount,
      localCount
    }
  }
  if (hasOffline) {
    return {
      kind: 'offline',
      label: offlineCount > 1 ? `Offline · ${offlineCount}` : 'Offline',
      shortLabel: 'Offline',
      tooltip,
      hasRemote,
      hasOffline,
      hasLocal,
      remoteCount,
      offlineCount,
      localCount
    }
  }
  if (hasLocal) {
    return {
      kind: 'local',
      label: localCount > 1 ? `Local · ${localCount}` : 'Local',
      shortLabel: 'Local',
      tooltip,
      hasRemote,
      hasOffline,
      hasLocal,
      remoteCount,
      offlineCount,
      localCount
    }
  }
  return {
    kind: null,
    label: '',
    shortLabel: '',
    tooltip: '',
    hasRemote: false,
    hasOffline: false,
    hasLocal: false,
    remoteCount: 0,
    offlineCount: 0,
    localCount: 0
  }
}
