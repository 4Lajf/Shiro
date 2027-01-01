/**
 * Shared option arrays used across Settings tabs and FirstLaunchSetupModal
 * so labels, values, and ordering stay consistent from a single source of truth.
 */

export const LOGO_LANG_OPTIONS = Object.freeze([
  { value: 'japanese', label: 'Japanese' },
  { value: 'english', label: 'English' }
])

export const SUBTITLE_LANGUAGE_OPTIONS = Object.freeze([
  { value: '', label: 'None' },
  { value: 'eng', label: 'English' },
  { value: 'jpn', label: 'Japanese' },
  { value: 'chi', label: 'Chinese' },
  { value: 'por', label: 'Portuguese' },
  { value: 'spa', label: 'Spanish (Spain)' },
  { value: 'lat', label: 'Spanish (Latin America)' },
  { value: 'ger', label: 'German' },
  { value: 'pol', label: 'Polish' },
  { value: 'cze', label: 'Czech' },
  { value: 'dan', label: 'Danish' },
  { value: 'gre', label: 'Greek' },
  { value: 'fin', label: 'Finnish' },
  { value: 'fre', label: 'French' },
  { value: 'hun', label: 'Hungarian' },
  { value: 'ita', label: 'Italian' },
  { value: 'kor', label: 'Korean' },
  { value: 'dut', label: 'Dutch' },
  { value: 'nor', label: 'Norwegian' },
  { value: 'rum', label: 'Romanian' },
  { value: 'rus', label: 'Russian' },
  { value: 'slo', label: 'Slovak' },
  { value: 'swe', label: 'Swedish' },
  { value: 'ara', label: 'Arabic' },
  { value: 'idn', label: 'Indonesian' }
])

export const RESOLUTION_OPTIONS = Object.freeze([
  { value: '2160', label: '2160p' },
  { value: '1080', label: '1080p' },
  { value: '720', label: '720p' },
  { value: '', label: 'Any' }
])

export const CHINESE_ANIME_OPTIONS = Object.freeze([
  { value: 'all', label: 'Show all' },
  { value: 'popular', label: 'Popular only' },
  { value: 'hide', label: 'Hide all' }
])

/** The list statuses "Spoiler control" hides spoilers for; a show on no list counts as its own. */
export const SPOILER_STATUS_OPTIONS = Object.freeze([
  { value: 'CURRENT', label: 'Watching' },
  { value: 'PLANNING', label: 'Planning' },
  { value: 'PAUSED', label: 'Paused' },
  { value: 'DROPPED', label: 'Dropped' },
  { value: 'REPEATING', label: 'Rewatching' },
  { value: 'NOTONLIST', label: 'Not on your list' }
])

/**
 * The statuses after "Spoiler control" was set to a level. Turned on with none chosen it hid nothing: then it is all of them, but for
 * a show that is watched again.
 * @param {string} level @param {string[]} statuses
 * @returns {string[]}
 */
export function spoilerStatusFor (level, statuses) {
  if (level === 'off') return []
  return statuses?.length ? statuses : SPOILER_STATUS_OPTIONS.map(({ value }) => value).filter((value) => value !== 'REPEATING')
}

export const EXPOSE_OPTIONS = Object.freeze([
  { value: 'lan', label: 'Home network' },
  { value: 'tailscale', label: 'Tailscale' }
])

export const SERVER_MODE_OPTIONS = Object.freeze([
  { value: 'pc', label: 'Shiro on PC' },
  { value: 'custom', label: 'Custom Shiro Server' },
  { value: 'jellyfin', label: 'Jellyfin' },
  { value: 'emby', label: 'Emby' },
  { value: 'plex', label: 'Plex' },
  { value: 'webdav', label: 'WebDAV (Synology / QNAP / Nextcloud)' },
  { value: 'http-index', label: 'Web file folder' }
])

export const STREAM_QUALITY_OPTIONS = Object.freeze([
  { value: 'auto', label: 'Auto (Recommended)' },
  { value: 'original', label: 'Original quality (Direct Play)' },
  { value: 'tv-compat', label: 'TV-friendly (Smoother on TVs)' },
  { value: '720p', label: '720p (Bandwidth saver)' },
  { value: '480p', label: '480p (Low mobile data)' }
])

export const PREFETCH_COUNT_OPTIONS = Object.freeze([
  { value: 1, label: 'Next 1 episode' },
  { value: 2, label: 'Next 2 episodes' },
  { value: 3, label: 'Next 3 episodes' }
])
