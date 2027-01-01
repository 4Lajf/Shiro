/**
 * Pure helpers for:
 * 1. Release modal server/source selection & clear live "fetching from <server>" status.
 * 2. Media & episode source availability indicators (connected NAS/PC, saved offline, on this device).
 *
 * Zero browser/Electron imports so plain-Node selftests cover it directly.
 */

import { shortDeviceLabel } from './remoteServer/protocol.js'
import { episodeNumber } from './anime/joinedFile.js'

export const MODAL_SOURCES_STORAGE_KEY = 'shiro.modalSelectedSources'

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
 *   shiro?: { enabled?: boolean, url?: string, label?: string } | null,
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
export function buildModalServerOptions ({ remote = null, shiro = null, extensions = [] } = {}) {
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

  if (shiro?.enabled) {
    const host = hostLabelFromUrl(shiro.url)
    const label = String(shiro.label || '').trim() || (host ? `Shiro (${host})` : 'Shiro Index')
    out.push({
      id: 'shiro',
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
 * Extract lightweight media terms (resolution, codec, audio tags) from a local or remote filename
 * so multiple local/server releases for the same episode are easy to compare at a glance.
 * @param {string} fileName
 * @returns {Array<{ text: string, chip?: string }>}
 */
function quickFilenameTerms (fileName) {
  const s = String(fileName || '')
  if (!s) return []
  const terms = []
  const seen = new Set()
  const add = (text, chip) => {
    if (!text || seen.has(text)) return
    seen.add(text)
    terms.push(chip ? { text, chip } : { text })
  }
  const resMatch = /\b(2160p|1080p|720p|480p|4K)\b/i.exec(s)
  if (resMatch) add(resMatch[1].toUpperCase() === '4K' ? '2160p' : resMatch[1].toLowerCase(), 'var(--quaternary-color)')
  if (/\bdual[\s._-]?audio\b|\bmulti[\s._-]?audio\b/i.test(s)) add('Dual Audio')
  if (/\b(?:hevc|x265|h\.?265)\b/i.test(s)) add('HEVC')
  else if (/\bav1\b/i.test(s)) add('AV1')
  else if (/\b(?:avc|x264|h\.?264)\b/i.test(s)) add('AVC')
  if (/\bflac\b/i.test(s)) add('FLAC')
  else if (/\bopus\b/i.test(s)) add('Opus')
  else if (/\b(?:ddp|dd\+|eac3)\b/i.test(s)) add('DDP')
  if (/\b(?:bdrip|bluray|blu-ray|\bbd\b)\b/i.test(s)) add('BD')
  return terms
}

/**
 * Build optional sidecar audio chip labels for a local or remote release row.
 * @param {Array<{ label?: string, languageLabel?: string, name?: string }> | null | undefined} sidecarAudio
 * @returns {Array<{ text: string, cls: string, title: string }>}
 */
function sidecarAudioLabels (sidecarAudio) {
  if (!Array.isArray(sidecarAudio) || !sidecarAudio.length) return []
  const names = [...new Set(sidecarAudio.map((a) => String(a?.label || a?.languageLabel || a?.name || '').trim()).filter(Boolean))]
  if (!names.length) return []
  const first = names[0]
  const text = names.length > 1 ? `+ ${first} +${names.length - 1}` : `+ ${first}`
  return [{
    text,
    cls: 'chip-good',
    title: `External audio track attaches automatically: ${names.join(', ')}`
  }]
}

/**
 * Convert a saved remote episode entry into a TorrentCard-compatible row for the release modal.
 *
 * @param {any} remoteEp
 * @param {{ serverLabel?: string, serverUrl?: string, episode?: number, sidecarAudio?: Array<any> }} [opts]
 * @returns {any | null}
 */
export function remoteEpisodeToModalRow (remoteEp, { serverLabel = 'PC', serverUrl = '', episode = null, sidecarAudio = [] } = {}) {
  if (!remoteEp || !remoteEp.id) return null
  const label = shortDeviceLabel(serverLabel) || 'PC'
  const fileName = String(remoteEp.name || (episode != null ? `Episode ${episode}` : 'Saved episode')).trim()
  const mtime = Number(remoteEp.mtime)
  const date = Number.isFinite(mtime) && mtime > 0 ? new Date(mtime) : null
  const size = Number(remoteEp.size) > 0 ? Number(remoteEp.size) : null
  const host = hostLabelFromUrl(serverUrl)
  const audioList = [
    ...(Array.isArray(remoteEp.audioTracks) ? remoteEp.audioTracks : []),
    ...(Array.isArray(sidecarAudio) ? sidecarAudio : [])
  ]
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
        { text: `Saved on ${label}`, cls: 'chip-good', title: `Stream saved file directly from ${label}${host ? ` (${host})` : ''}` },
        ...sidecarAudioLabels(audioList)
      ],
      terms: quickFilenameTerms(fileName),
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
 * Convert a local disk file entry (`libraryDiskMap`) into a TorrentCard-compatible row for the release modal.
 *
 * @param {{ path: string, size?: number, mtime?: number, episode?: number }} fileEntry
 * @param {{ deviceLabel?: string, episode?: number | null, sidecarAudio?: Array<any> }} [opts]
 * @returns {any | null}
 */
export function localFileToModalRow (fileEntry, { deviceLabel = 'This device', episode = null, sidecarAudio = [] } = {}) {
  const fullPath = String(fileEntry?.path || '').trim()
  if (!fullPath) return null
  const baseName = fullPath.split(/[\\/]/).pop() || (episode != null ? `Episode ${episode}` : 'Local file')
  const label = shortDeviceLabel(deviceLabel) || 'This device'
  const mtime = Number(fileEntry?.mtime)
  const date = Number.isFinite(mtime) && mtime > 0 ? new Date(mtime) : null
  const size = Number(fileEntry?.size) > 0 ? Number(fileEntry.size) : null
  const badgeText = label === 'This device' ? 'On this device' : `On ${label}`
  return {
    key: `localfile:${fullPath}`,
    copyKey: null,
    title: baseName,
    hash: '',
    infoHash: '',
    kind: 'localFile',
    localFilePath: fullPath,
    link: '',
    nzbUrl: '',
    size,
    seeders: null,
    leechers: null,
    downloads: null,
    date,
    dateKnown: Boolean(date),
    batch: false,
    source: {
      managed: true,
      local: true,
      name: badgeText
    },
    parseObject: {
      release_group: label,
      file_name: baseName,
      ...(episode != null ? { episode_number: Number(episode) } : {})
    },
    served: {
      cardType: 'default',
      crown: null,
      groupName: label,
      displayName: baseName,
      labels: [
        { text: badgeText, cls: 'chip-good', title: `Already downloaded on ${label}: ${fullPath}` },
        ...sidecarAudioLabels(sidecarAudio)
      ],
      terms: quickFilenameTerms(baseName),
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
 * Convert a mobile offline-cached episode (`offlineEpisodes`) into a TorrentCard-compatible row.
 *
 * @param {any} offlineEp
 * @param {{ episode?: number | null }} [opts]
 * @returns {any | null}
 */
export function offlineEpisodeToModalRow (offlineEp, { episode = null } = {}) {
  if (!offlineEp || !offlineEp.id) return null
  const fileName = String(offlineEp.name || offlineEp.title || (episode != null ? `Episode ${episode}` : 'Offline episode')).trim()
  const savedAt = Number(offlineEp.savedAt)
  const date = Number.isFinite(savedAt) && savedAt > 0 ? new Date(savedAt) : null
  const size = Number(offlineEp.size) > 0 ? Number(offlineEp.size) : null
  return {
    key: `offline:${offlineEp.id}`,
    copyKey: null,
    title: fileName,
    hash: '',
    infoHash: '',
    kind: 'offline',
    offlineEpisode: offlineEp,
    link: '',
    nzbUrl: '',
    size,
    seeders: null,
    leechers: null,
    downloads: null,
    date,
    dateKnown: Boolean(date),
    batch: false,
    source: {
      managed: true,
      local: true,
      offline: true,
      name: 'Saved offline'
    },
    parseObject: {
      release_group: 'This device',
      file_name: fileName,
      ...(episode != null ? { episode_number: Number(episode) } : {})
    },
    served: {
      cardType: 'default',
      crown: null,
      groupName: 'This device',
      displayName: fileName,
      labels: [
        { text: 'Saved offline · This device', cls: 'chip-good', title: 'Play saved offline copy from this device' }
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
 * Place already-downloaded media (saved offline, local disk / torrent copies, and remote server copies)
 * first in the Releases window while keeping all remaining internet releases in their exact ranked order.
 * Also ensures local WebTorrent-matched rows carry an explicit location chip ("On this device").
 *
 * @param {any[] | null | undefined} rows
 * @param {any[] | null | undefined} [savedRows]
 * @returns {any[]}
 */
export function promoteDownloadedModalRows (rows, savedRows = []) {
  const list = Array.isArray(rows) ? rows : []
  const extra = (Array.isArray(savedRows) ? savedRows : []).filter(Boolean)
  const localTorrentRows = []
  const internetRows = []
  const seenLocalNames = new Set()

  for (const row of list) {
    if (!row) continue
    if (row.source?.managed && !row.source?.remote) {
      const chipText = String(row.source?.name || '').toLowerCase().includes('downloading')
        ? 'Downloading · This device'
        : 'On this device'
      const withChip = row.served
        ? (Array.isArray(row.served.labels) && row.served.labels.some((l) => /this device|saved on|saved offline/i.test(String(l?.text || '')))
            ? row
            : {
                ...row,
                served: {
                  ...row.served,
                  labels: [{ text: chipText, cls: 'chip-good', title: row.source?.name || chipText }, ...(row.served.labels || [])]
                }
              })
        : row
      localTorrentRows.push(withChip)
      const normTitle = String(row.title || row.parseObject?.file_name || '').trim().toLowerCase()
      if (normTitle) seenLocalNames.add(normTitle)
    } else {
      internetRows.push(row)
    }
  }

  // Deduplicate local disk file rows whose base filename already appears as a local WebTorrent row.
  const dedupedExtra = []
  const seenKeys = new Set()
  for (const row of extra) {
    const k = String(row.key || '')
    if (k && seenKeys.has(k)) continue
    if (row.kind === 'localFile') {
      const base = String(row.title || '').trim().toLowerCase()
      const baseNoExt = base.replace(/\.[^.]{2,5}$/, '')
      if (base && [...seenLocalNames].some((n) => n === base || (baseNoExt && n.replace(/\.[^.]{2,5}$/, '') === baseNoExt))) {
        continue
      }
    }
    if (k) seenKeys.add(k)
    dedupedExtra.push(row)
  }

  // Priority order: offline/local files -> local torrent copies -> remote server copies -> internet releases.
  const localExtra = dedupedExtra.filter((r) => r.kind !== 'remote')
  const remoteExtra = dedupedExtra.filter((r) => r.kind === 'remote')
  return [...localExtra, ...localTorrentRows, ...remoteExtra, ...internetRows]
}

/**
 * Check whether a remote episode entry covers a given episode number (exact or multi-episode span).
 * @param {any} entry
 * @param {number} episode
 * @returns {boolean}
 */
function remoteEntryCoversEpisode (entry, episode) {
  const ep = episodeNumber(episode)
  if (!entry || ep == null) return false
  if (episodeNumber(entry.episode) === ep) return true
  const first = Number(entry.span?.first)
  const last = Number(entry.span?.last)
  return Number.isFinite(first) && Number.isFinite(last) && ep >= first && ep <= last
}

/**
 * Collect distinct episode numbers covered by a list of remote episode entries (exact + multi-episode spans).
 * @param {Array<any> | null | undefined} remoteEpisodes
 * @returns {Set<number>}
 */
export function remoteEpisodeNumbers (remoteEpisodes) {
  /** @type {Set<number>} */
  const set = new Set()
  if (!Array.isArray(remoteEpisodes) || !remoteEpisodes.length) return set
  for (const e of remoteEpisodes) {
    if (!e) continue
    const first = Number(e.span?.first)
    const last = Number(e.span?.last)
    if (Number.isFinite(first) && Number.isFinite(last) && last >= first && last - first <= 500) {
      for (let n = first; n <= last; n++) set.add(n)
    } else {
      const ep = episodeNumber(e.episode)
      if (ep != null) set.add(ep)
    }
  }
  return set
}

/**
 * Count distinct episode numbers covered by a list of remote episode entries.
 * @param {Array<any>} remoteEpisodes
 * @returns {number}
 */
function countRemoteEpisodes (remoteEpisodes) {
  return remoteEpisodeNumbers(remoteEpisodes).size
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
  const cleanRemoteLabel = shortDeviceLabel(remoteLabel) || 'PC'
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
