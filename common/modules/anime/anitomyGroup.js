/**
 * Infer release groups Anitomy often misses when they appear unbracketed
 * (e.g. "… WEB-DL VARYG (…)", "… H.264-VARYG").
 */

/** Tokens that look like groups but are release-source / codec / language tags. */
const NOT_RELEASE_GROUP = new Set([
  'web', 'webdl', 'web-dl', 'webrip', 'bdrip', 'bluray', 'blu-ray', 'hdtv', 'dvdrip', 'bd', 'remux',
  'nf', 'amzn', 'cr', 'hidive', 'funi', 'funimation', 'adn', 'baha', 'bilibili', 'disney', 'hulu',
  // Streaming / platform source tags Anitomy often misreads as groups
  'dsnp', 'dsn+', 'd+', 'atvp', 'atv+', 'hmax', 'hulu', 'nf', 'amzn', 'pcok', 'iq', 'iqiyi',
  'avc', 'hevc', 'x264', 'x265', 'h264', 'h265', 'av1', 'aac', 'flac', 'opus', 'ac3', 'eac3', 'dts',
  'dual', 'multisub', 'multi', 'sub', 'dub', 'uncensored', 'censored', 'v0', 'v1', 'v2', 'v3',
  'eng', 'jpn', 'chi', 'raw', 'softsub', 'hardsub', 'mkv', 'mp4', 'batch', 'no group'
])

/** Known unbracketed groups — if the title contains the string, use it. */
const KNOWN_UNBRACKETED_GROUPS = ['NanDesuKa', 'VARYG']

/**
 * @param {unknown} group
 * @returns {boolean}
 */
export function isWeakReleaseGroup (group) {
  const s = String(group || '').trim()
  if (!s) return true
  if (s.length > 24) return true
  if (/\s/.test(s)) return true // parenthetical aliases like "Yani Neko"
  if (NOT_RELEASE_GROUP.has(s.toLowerCase())) return true
  if (/^\d{3,4}p$/i.test(s)) return true
  return false
}

/**
 * @param {string} fileName
 * @returns {string | null}
 */
export function inferUnbracketedReleaseGroup (fileName) {
  const raw = String(fileName || '')
  if (!raw) return null
  for (const group of KNOWN_UNBRACKETED_GROUPS) {
    if (raw.toUpperCase().includes(group.toUpperCase())) return group
  }
  return null
}

/**
 * @param {{ release_group?: string, file_name?: string } | null | undefined} obj
 * @param {string} [sourceTitle]
 * @returns {string | null} inferred group when applied
 */
export function applyInferredReleaseGroup (obj, sourceTitle = '') {
  if (!obj) return null
  const inferred = inferUnbracketedReleaseGroup(sourceTitle || obj.file_name || '')
  if (!inferred) return null
  // Known unbracketed groups always win over false-positive platform tags (DSNP, etc.).
  if (isWeakReleaseGroup(obj.release_group) || String(obj.release_group || '').toUpperCase() !== inferred.toUpperCase()) {
    obj.release_group = inferred
    return inferred
  }
  return null
}
