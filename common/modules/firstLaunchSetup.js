/**
 * Pure gating and state-transition helpers for the one-time first-launch setup modal
 * (common viewing preferences + download folder + automatic downloads).
 *
 * Pure and import-free so plain-Node selftests cover it directly.
 */

const VALID_TITLE_LANGS = new Set(['romaji', 'english'])
const VALID_THEMES = new Set(['default-dark', 'default-amoled'])
const VALID_RESOLUTIONS = new Set(['2160', '1080', '720', ''])
const VALID_LANG_CODE = /^[a-z]{3}$/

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
  if (isAndroid && !keepsDownloadRecords) return false

  const seasonal = settings.seasonal && typeof settings.seasonal === 'object' ? settings.seasonal : {}
  const autoDecided = !keepsDownloadRecords || !!seasonal.autoGrab || !!seasonal.autoGrabOffered
  const folderDecided = isAndroid || !!String(settings.torrentPathNew || '').trim() || !!settings.downloadFolderAsked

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
  audioLanguage,
  subtitleLanguage,
  resolution,
  presetTheme,
  clipRecorderEnabled,
  keepsDownloadRecords = true,
  isAndroid = false
}) {
  const folder = String(downloadFolder || '').trim()
  /** @type {Record<string, any>} */
  const settingsPatch = { firstLaunchDone: true }
  /** @type {Record<string, any>} */
  const seasonalPatch = {}

  if (keepsDownloadRecords) {
    seasonalPatch.autoGrabOffered = true
    if (action === 'save') {
      seasonalPatch.autoGrab = !!autoGrab
    }
  }

  if (action === 'save') {
    if (typeof titleLang === 'string' && VALID_TITLE_LANGS.has(titleLang)) {
      settingsPatch.titleLang = titleLang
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
    if (typeof presetTheme === 'string' && VALID_THEMES.has(presetTheme)) {
      settingsPatch.presetTheme = presetTheme
    }
    if (!isAndroid && typeof clipRecorderEnabled === 'boolean') {
      settingsPatch.clipRecorderEnabled = clipRecorderEnabled
    }
  }

  if (!isAndroid) {
    if (folder) {
      settingsPatch.torrentPathNew = folder
      settingsPatch.downloadFolderAsked = true
    } else if (action === 'save') {
      // User explicitly continued with the temporary folder rather than skipping.
      settingsPatch.downloadFolderAsked = true
    }
  }

  return { settingsPatch, seasonalPatch }
}
