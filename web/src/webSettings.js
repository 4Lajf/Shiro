/**
 * Standalone web preferences over the exact shared defaults (`DEFAULT_SEASONAL` + desktop app global defaults).
 * Stored in `localStorage['shiru-web-search']` (preserved for parity test & existing browser visitors) without pulling in
 * the desktop app's IndexedDB cache or Electron settings store.
 */
import { DEFAULT_SEASONAL } from '@/modules/seasonal/defaults.js'
import { RANK_RESOLUTIONS, RANK_SIZE_BANDS } from '@/modules/seasonal/grab/rankPrefs.js'

const KEY = 'shiru-web-search'
const ADULT_ACK_KEY = 'ari-adult-confirmed'

/** Default preferred release groups for the standalone web index. */
export const DEFAULT_WEB_GROUPS = Object.freeze(['SubsPlease', 'Erai-raws', 'ASW'])

/** Global app defaults for the standalone web index. */
export const DEFAULT_WEB_APP = Object.freeze({
  adult: 'hentai',
  titleLang: 'romaji',
  preferDubs: false,
  torrentStreamedDownload: true,
  audioLanguage: 'jpn',
  subtitleLanguage: 'eng'
})

/** Whether an AniList media object is marked adult / Hentai. @param {any} m */
export function isAdultMedia (m) {
  return !!(m?.isAdult || (Array.isArray(m?.genres) && m.genres.includes('Hentai')))
}

/** Whether the viewer already confirmed the 18+ warning in this session. */
export function isAdultConfirmed () {
  try { return globalThis.sessionStorage?.getItem(ADULT_ACK_KEY) === '1' } catch { return false }
}

/** Persist the viewer's 18+ warning acknowledgement for the current browser session. */
export function setAdultConfirmed (ok = true) {
  try {
    if (ok) globalThis.sessionStorage?.setItem(ADULT_ACK_KEY, '1')
    else globalThis.sessionStorage?.removeItem(ADULT_ACK_KEY)
  } catch {}
}

/** @returns {{ seasonal: Record<string, any>, app: Record<string, any> }} */
export function defaultWebState () {
  return {
    seasonal: {
      ...DEFAULT_SEASONAL,
      groups: [...DEFAULT_WEB_GROUPS],
      blacklistGroups: [...DEFAULT_SEASONAL.blacklistGroups],
      trustedGroups: [...DEFAULT_SEASONAL.trustedGroups],
      usenet: { ...DEFAULT_SEASONAL.usenet, provider: { ...DEFAULT_SEASONAL.usenet.provider } },
      perShow: {}
    },
    app: { ...DEFAULT_WEB_APP }
  }
}

/** Read saved choices from localStorage and layer them over the exact defaults. */
export function loadWebSettings () {
  const state = defaultWebState()
  let saved = null
  try { saved = JSON.parse(globalThis.localStorage?.getItem(KEY) || 'null') } catch {}
  if (!saved || typeof saved !== 'object') return state
  if (typeof saved.resolution === 'string' && RANK_RESOLUTIONS.includes(saved.resolution)) {
    state.seasonal.resolution = saved.resolution
  }
  if (Array.isArray(saved.groups)) {
    state.seasonal.groups = saved.groups.filter((g) => typeof g === 'string' && g.trim()).map((g) => g.trim())
  }
  if (typeof saved.autoGrabSize === 'string' && (saved.autoGrabSize === '' || RANK_SIZE_BANDS.includes(saved.autoGrabSize))) {
    state.seasonal.autoGrabSize = saved.autoGrabSize
  }
  if (saved.titleLang === 'romaji' || saved.titleLang === 'english') {
    state.app.titleLang = saved.titleLang
  }
  if (typeof saved.preferDubs === 'boolean') {
    state.app.preferDubs = saved.preferDubs
  }
  if (saved.adult === 'none' || saved.adult === 'hentai') {
    state.app.adult = saved.adult
  }
  return state
}

/** Persist the viewer's web preferences. @param {{ seasonal: Record<string, any>, app: Record<string, any> }} state */
export function saveWebSettings (state) {
  const payload = {
    resolution: state.seasonal.resolution,
    groups: state.seasonal.groups,
    autoGrabSize: state.seasonal.autoGrabSize,
    titleLang: state.app.titleLang,
    preferDubs: state.app.preferDubs,
    adult: state.app.adult
  }
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify(payload)) } catch {}
}

/** Count how many preferences differ from defaults (for the Preferences button badge). */
export function customSettingsCount (state) {
  const base = defaultWebState()
  let n = 0
  if (state.seasonal.resolution !== base.seasonal.resolution) n++
  if (JSON.stringify(state.seasonal.groups) !== JSON.stringify(base.seasonal.groups)) n++
  if (state.seasonal.autoGrabSize !== base.seasonal.autoGrabSize) n++
  if (state.app.titleLang !== base.app.titleLang) n++
  if (state.app.preferDubs !== base.app.preferDubs) n++
  if (state.app.adult !== base.app.adult) n++
  return n
}
