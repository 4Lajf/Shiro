/**
 * Pure gating and state-transition helpers for the one-time first-launch setup modal
 * (common viewing preferences + download folder + automatic downloads).
 *
 * Pure and import-free so plain-Node selftests cover it directly.
 */

const VALID_TITLE_LANGS = new Set(['romaji', 'english'])
const VALID_LOGO_LANGS = new Set(['japanese', 'english'])
const VALID_THEMES = new Set(['default-dark', 'default-amoled'])
const VALID_RESOLUTIONS = new Set(['2160', '1080', '720', ''])
const VALID_STREAM_QUALITIES = new Set(['auto', 'original', 'tv-compat', '720p', '480p'])
const VALID_CHINESE_ANIME = new Set(['all', 'popular', 'hide'])
const VALID_LANG_CODE = /^[a-z]{3}$/

/** @param {unknown} url */
const serverOf = (url) => { try { return new URL(String(url)).origin } catch { return '' } }

/**
 * What the setup window holds for the home media server (its key, sign-in and other addresses), kept apart by the server it is for:
 * another address typed over the first one must not get the first one's key. Back at the first address its own are there again.
 * @param {string} url the address the fields are for when the window opens
 */
export function createServerKeys (url) {
  /** @type {Map<string, Record<string, string>>} */
  const held = new Map()
  let at = serverOf(url)
  return {
    /** The fields belong to this address now: that server gave them. @param {string} url */
    hold (url) { at = serverOf(url) },
    /**
     * @template {Record<string, string>} T
     * @param {string} url the address as it stands now
     * @param {T} fields what is filled in
     * @returns {T} what is filled in for that address: empty for a server nothing was entered for. What was entered before there
     *   was any address stays, for the first one
     */
    at (url, fields) {
      const next = serverOf(url)
      if (next === at) return fields
      const before = at
      if (before) held.set(before, fields)
      at = next
      return /** @type {T} */ (held.get(next) ?? (before ? Object.fromEntries(Object.keys(fields).map((key) => [key, ''])) : fields))
    }
  }
}

/**
 * Determine whether the first-launch setup modal should open for the given settings snapshot.
 *
 * - Never opens once `firstLaunchDone` is true.
 * - Never bothers existing desktop installs where both automatic downloads and download folder
 *   were already configured or answered.
 * - Opens once on a fresh install (or an install that has not answered either choice yet).
 *
 * @param {Record<string, any> | null | undefined} settings
 * @param {{ keepsDownloadRecords?: boolean, isAndroid?: boolean }} [opts]
 * @returns {boolean}
 */
export function shouldShowFirstLaunchSetup (settings, { keepsDownloadRecords = true, isAndroid = false } = {}) {
  if (!settings || typeof settings !== 'object') return false
  if (settings.firstLaunchDone) return false

  const seasonal = settings.seasonal && typeof settings.seasonal === 'object' ? settings.seasonal : {}
  if (isAndroid) {
    // Existing Android/TV installs that already paired a media server or answered auto-grab are not nagged.
    const rs = settings.remoteServer && typeof settings.remoteServer === 'object' ? settings.remoteServer : null
    const alreadyPaired = Boolean(rs && (String(rs.token || '').trim() || String(rs.url || '').trim()))
    const autoDecided = keepsDownloadRecords && (!!seasonal.autoGrab || !!seasonal.autoGrabOffered)
    return !(alreadyPaired || autoDecided)
  }

  const autoDecided = !keepsDownloadRecords || !!seasonal.autoGrab || !!seasonal.autoGrabOffered
  const folderDecided = !!String(settings.torrentPathNew || '').trim() || !!settings.downloadFolderAsked

  return !(autoDecided && folderDecided)
}

/**
 * Compute the settings patch to persist when the user finishes or skips first-launch setup.
 *
 * @param {{
 *   action: 'save' | 'skip',
 *   autoGrab?: boolean,
 *   downloadFolder?: string | null,
 *   titleLang?: string,
 *   logoLang?: string,
 *   audioLanguage?: string,
 *   subtitleLanguage?: string,
 *   resolution?: string,
 *   presetTheme?: string,
 *   keepsDownloadRecords?: boolean,
 *   isAndroid?: boolean
 * }} input
 * @returns {{
 *   settingsPatch: Record<string, any>,
 *   seasonalPatch: Record<string, any>
 * }}
 */
export function buildFirstLaunchPatch ({
  action,
  autoGrab = false,
  downloadFolder = '',
  titleLang,
  logoLang,
  audioLanguage,
  subtitleLanguage,
  resolution,
  chineseAnime,
  presetTheme,
  clipRecorderEnabled,
  lanLibrarySync,
  remoteStreamQuality,
  remoteNotifyNewEpisodes,
  smartPrefetchOffline,
  smartPrefetchCount,
  offlineMaxGb,
  remoteServerPatch,
  keepsDownloadRecords = true,
  isAndroid = false,
  isTV = false,
  relaunch = false
}) {
  const folder = String(downloadFolder || '').trim()
  /** @type {Record<string, any>} */
  const settingsPatch = relaunch ? {} : { firstLaunchDone: true }
  /** @type {Record<string, any>} */
  const seasonalPatch = {}

  if (keepsDownloadRecords) {
    if (!relaunch) seasonalPatch.autoGrabOffered = true
    if (action === 'save') {
      seasonalPatch.autoGrab = !!autoGrab
    }
  }

  if (action === 'save') {
    if (typeof titleLang === 'string' && VALID_TITLE_LANGS.has(titleLang)) {
      settingsPatch.titleLang = titleLang
    }
    if (typeof logoLang === 'string' && VALID_LOGO_LANGS.has(logoLang)) {
      settingsPatch.logoLang = logoLang
    }
    if (typeof audioLanguage === 'string' && VALID_LANG_CODE.test(audioLanguage)) {
      settingsPatch.audioLanguage = audioLanguage
    }
    if (typeof subtitleLanguage === 'string' && (subtitleLanguage === '' || VALID_LANG_CODE.test(subtitleLanguage))) {
      settingsPatch.subtitleLanguage = subtitleLanguage
    }
    if (typeof resolution === 'string' && VALID_RESOLUTIONS.has(resolution)) {
      settingsPatch.rssQuality = resolution
      seasonalPatch.resolution = resolution
    }
    if (typeof chineseAnime === 'string' && VALID_CHINESE_ANIME.has(chineseAnime)) {
      settingsPatch.chineseAnime = chineseAnime
    }
    if (typeof presetTheme === 'string' && VALID_THEMES.has(presetTheme)) {
      settingsPatch.presetTheme = presetTheme
    }
    if (!isAndroid && typeof clipRecorderEnabled === 'boolean') {
      settingsPatch.clipRecorderEnabled = clipRecorderEnabled
    }
    if (typeof lanLibrarySync === 'boolean') {
      settingsPatch.lanLibrarySync = lanLibrarySync
    }
    if (typeof remoteStreamQuality === 'string' && VALID_STREAM_QUALITIES.has(remoteStreamQuality)) {
      settingsPatch.remoteStreamQuality = remoteStreamQuality
    }
    if (typeof remoteNotifyNewEpisodes === 'boolean') {
      settingsPatch.remoteNotifyNewEpisodes = remoteNotifyNewEpisodes
    }
    if (isAndroid && typeof smartPrefetchOffline === 'boolean') {
      settingsPatch.smartPrefetchOffline = smartPrefetchOffline
    }
    if (isAndroid && Number.isInteger(Number(smartPrefetchCount))) {
      const n = Number(smartPrefetchCount)
      if (n >= 1 && n <= 3) settingsPatch.smartPrefetchCount = n
    }
    if (isAndroid && Number.isFinite(Number(offlineMaxGb))) {
      const gb = Math.round(Number(offlineMaxGb))
      if (gb >= 1 && gb <= 100) settingsPatch.offlineMaxGb = gb
    }
    if (remoteServerPatch && typeof remoteServerPatch === 'object') {
      settingsPatch.remoteServerPatch = remoteServerPatch
    }
  }

  if (!isTV) {
    if (folder) {
      if (action === 'save' || !relaunch) {
        settingsPatch.torrentPathNew = folder
        settingsPatch.downloadFolderAsked = true
      }
    } else if (!isAndroid && action === 'save' && !relaunch) {
      // User explicitly continued with the temporary folder rather than skipping.
      settingsPatch.downloadFolderAsked = true
    }
  }

  return { settingsPatch, seasonalPatch }
}
