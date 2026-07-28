/**
 * Always-on torrent content safety: reject torrents that include executables / scripts.
 */

/** Extensions Shiru will never download (case-insensitive, no dot). */
export const DANGEROUS_TORRENT_EXTENSIONS = Object.freeze([
  // Windows executables / installers / drivers
  'exe', 'msi', 'msp', 'mst', 'msu', 'com', 'scr', 'pif', 'cpl', 'msc',
  'dll', 'sys', 'vxd', 'drv', 'ocx', 'ax', 'msix', 'appx', 'cab', 'gadget',
  // Scripts / automation / scheduled tasks
  'bat', 'cmd', 'ps1', 'vbs', 'vbe', 'jse', 'wsf', 'wsh', 'ws', 'vb',
  'hta', 'inf', 'reg', 'rgs', 'scf', 'job',
  // Shortcuts / internet shortcuts / help
  'lnk', 'url', 'chm',
  // macOS packages / Automator
  'dmg', 'pkg', 'app', 'action', 'command', 'workflow',
  // Linux / JVM / mobile packages
  'deb', 'rpm', 'jar', 'apk',
  // Shell / interpreters
  'sh', 'bash', 'zsh', 'csh', 'fish',
  'py', 'rb', 'pl', 'phar', 'cgi',
  // Web shells / script pages (should never appear in anime releases)
  'js', 'html', 'htm', 'asp', 'aspx', 'php', 'jsp',
  // Disk images that can hide bootable malware (ISO excluded — used for BD remuxes)
  'img', 'vhd', 'vhdx'
])

const EXT_SET = new Set(DANGEROUS_TORRENT_EXTENSIONS)

/**
 * Double-extension / embedded executable tricks: video.exe.mkv, name.scr.avi, etc.
 * Keep in sync with high-risk executable / script extensions above.
 */
const EMBEDDED_DANGEROUS_RE = /\.(exe|scr|bat|cmd|ps1|vbs|vbe|msi|msp|mst|msu|com|pif|cpl|dll|sys|drv|ocx|jar|apk|hta|lnk|chm|msix|appx|cab|deb|rpm|dmg|pkg|js|html|htm|php|asp|aspx|jsp|img|vhd|vhdx)(\.|$)/i

/**
 * @param {string} fileName
 * @returns {boolean}
 */
export function isDangerousTorrentFileName (fileName) {
  const raw = String(fileName || '').trim()
  if (!raw) return false
  const base = raw.split(/[/\\]/).pop() || raw
  const lower = base.toLowerCase()
  if (EMBEDDED_DANGEROUS_RE.test(lower)) return true
  const dot = lower.lastIndexOf('.')
  if (dot < 0 || dot === lower.length - 1) return false
  const ext = lower.slice(dot + 1)
  return EXT_SET.has(ext)
}

/**
 * @param {Array<string | { name?: string }>} files
 * @returns {string[]} Dangerous file names (basename)
 */
export function findDangerousTorrentFiles (files) {
  const list = Array.isArray(files) ? files : []
  /** @type {string[]} */
  const hits = []
  for (const entry of list) {
    const name = typeof entry === 'string' ? entry : (entry?.name || '')
    if (!isDangerousTorrentFileName(name)) continue
    const base = String(name).split(/[/\\]/).pop() || String(name)
    hits.push(base)
  }
  return hits
}

/**
 * Human-readable summary for settings / toasts.
 * @param {string[]} dangerousNames
 * @param {number} [max=4]
 */
export function formatDangerousFilesMessage (dangerousNames, max = 4) {
  const names = (dangerousNames || []).filter(Boolean)
  if (!names.length) return 'Blocked unsafe torrent (dangerous files detected).'
  const shown = names.slice(0, max)
  const more = names.length > max ? ` (+${names.length - max} more)` : ''
  return `Blocked unsafe torrent: contains ${shown.join(', ')}${more}. Shiru never downloads executables or scripts.`
}
