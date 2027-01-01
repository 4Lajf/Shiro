/**
 * Pure helpers for "Reset to Defaults" so resetting app preferences never wipes
 * active/seeding/completed download records, offline AniList/MAL sync queues,
 * or paired home media server credentials.
 */

export const PRESERVED_GENERAL_KEYS = Object.freeze([
  'sync',
  'syncQueueAni',
  'syncQueueMal',
  'loadedTorrent',
  'stagingTorrents',
  'seedingTorrents',
  'completedTorrents'
])

const PRESERVED_REMOTE_SERVER_KEYS = [
  'enabled',
  'mode',
  'modeChosen',
  'url',
  'fallbackUrl',
  'wakeUrl',
  'token',
  'username',
  'password',
  'userId',
  'serverName',
  'deviceId',
  'deviceName',
  'serverKind',
  'mac',
  'tvWolRelay'
]

function clone (value) {
  if (typeof structuredClone === 'function') {
    try { return structuredClone(value) } catch {}
  }
  return JSON.parse(JSON.stringify(value))
}

/**
 * Build the next `settings` object for Reset to Defaults:
 * - Resets every preference back to `defaultSettings`.
 * - Preserves an active paired `remoteServer` connection (URL, token or sign-in, deviceId, WoL fields)
 *   while resetting non-pairing sync toggles back to defaults.
 * - Preserves `firstLaunchDone` when already completed so resetting settings does not trap
 *   the user in the first-launch wizard.
 * - Preserves the download folder while there are downloads: what is known of them is written down in it, and with another
 *   folder at the next start they are taken for gone and leave the list.
 *
 * @param {Record<string, any> | null | undefined} currentSettings
 * @param {Record<string, any>} defaultSettings
 * @param {{ keepsFolder?: boolean }} [o] `keepsFolder`: downloads are listed
 * @returns {Record<string, any>}
 */
export function buildResetSettingsValue (currentSettings, defaultSettings, { keepsFolder = false } = {}) {
  const next = clone(defaultSettings || {})
  const cur = currentSettings && typeof currentSettings === 'object' ? currentSettings : null
  if (!cur) return next

  if (cur.firstLaunchDone) {
    next.firstLaunchDone = true
  }

  if (keepsFolder) {
    for (const key of ['torrentPathNew', 'downloadFolderAsked']) next[key] = cur[key]
  }

  const curRemote = cur.remoteServer && typeof cur.remoteServer === 'object' ? cur.remoteServer : null
  const hasPairing = Boolean(
    curRemote && (
      String(curRemote.token || '').trim() ||
      String(curRemote.url || '').trim() ||
      curRemote.enabled
    )
  )
  if (hasPairing) {
    const baseRemote = next.remoteServer && typeof next.remoteServer === 'object' ? { ...next.remoteServer } : {}
    for (const key of PRESERVED_REMOTE_SERVER_KEYS) {
      if (curRemote[key] !== undefined) baseRemote[key] = curRemote[key]
    }
    next.remoteServer = baseRemote
  }

  return next
}
