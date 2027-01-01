/**
 * Pure helpers for standard media-server directory layouts (Jellyfin, Plex, Emby)
 * and sidecar external audio track metadata parsing.
 *
 * Zero browser/Node imports so plain-Node selftests cover it directly.
 */

export const AUDIO_EXT_SET = new Set([
  '.m4a', '.mka', '.aac', '.flac', '.opus', '.ogg', '.mp3', '.ac3', '.eac3', '.dts', '.wav'
])

/**
 * Standard marker files honored by Jellyfin/Emby (`.ignore`), Plex (`.plexignore`),
 * and Android/Kodi (`.nomedia`) to exclude a subdirectory from library scans.
 */
export const IGNORE_MARKER_FILES = new Set(['.ignore', '.plexignore', '.nomedia'])

/**
 * Utility/system folders that never contain anime shows at any depth.
 */
export const ALWAYS_IGNORED_MEDIA_DIRS = new Set([
  '_misc',
  '_unsorted',
  'samples',
  'sample',
  'backdrops',
  'theme-music',
  '.trashes',
  '@eadir',
  '$recycle.bin',
  'system volume information' // in the root of every drive, closed to everybody
])

/**
 * Per-show extras subfolders (Jellyfin / Plex / Emby conventions). Ignored only nested
 * inside a show folder (`depth >= 1`) so top-level category folders like `<root>/Shorts/<Show>/`
 * are never skipped or pruned.
 */
export const NESTED_IGNORED_MEDIA_DIRS = new Set([
  'extras',
  'extra',
  'featurettes',
  'trailers',
  'behind the scenes',
  'deleted scenes',
  'interviews',
  'shorts',
  'scenes'
])

export const IGNORED_MEDIA_DIRS = new Set([
  ...ALWAYS_IGNORED_MEDIA_DIRS,
  ...NESTED_IGNORED_MEDIA_DIRS
])

const SEASON_DIR_RX = /^(?:season[\s._-]*(\d{1,3})|s(\d{1,3})|specials?|ova|ovas|sp|sps|movies?|films?)$/i

const LANGUAGE_MAP = Object.freeze({
  pol: { code: 'pol', label: 'Polish' },
  pl: { code: 'pol', label: 'Polish' },
  vpl: { code: 'pol', label: 'Polish' },
  polish: { code: 'pol', label: 'Polish' },
  eng: { code: 'eng', label: 'English' },
  en: { code: 'eng', label: 'English' },
  english: { code: 'eng', label: 'English' },
  jpn: { code: 'jpn', label: 'Japanese' },
  ja: { code: 'jpn', label: 'Japanese' },
  jp: { code: 'jpn', label: 'Japanese' },
  japanese: { code: 'jpn', label: 'Japanese' },
  ger: { code: 'ger', label: 'German' },
  deu: { code: 'ger', label: 'German' },
  de: { code: 'ger', label: 'German' },
  fre: { code: 'fre', label: 'French' },
  fra: { code: 'fre', label: 'French' },
  fr: { code: 'fre', label: 'French' },
  spa: { code: 'spa', label: 'Spanish' },
  es: { code: 'spa', label: 'Spanish' },
  por: { code: 'por', label: 'Portuguese' },
  pt: { code: 'por', label: 'Portuguese' },
  ita: { code: 'ita', label: 'Italian' },
  it: { code: 'ita', label: 'Italian' },
  rus: { code: 'rus', label: 'Russian' },
  ru: { code: 'rus', label: 'Russian' },
  kor: { code: 'kor', label: 'Korean' },
  ko: { code: 'kor', label: 'Korean' },
  chi: { code: 'chi', label: 'Chinese' },
  zho: { code: 'chi', label: 'Chinese' },
  zh: { code: 'chi', label: 'Chinese' },
  ukr: { code: 'ukr', label: 'Ukrainian' },
  uk: { code: 'ukr', label: 'Ukrainian' },
  cze: { code: 'cze', label: 'Czech' },
  ces: { code: 'cze', label: 'Czech' },
  cs: { code: 'cze', label: 'Czech' },
  hun: { code: 'hun', label: 'Hungarian' },
  hu: { code: 'hun', label: 'Hungarian' }
})

/**
 * Whether a single folder basename is an ignored media-server utility/extras directory.
 * @param {string} dirName
 * @param {{ depth?: number }} [opts] `depth: 0` = immediate child of a library root
 * @returns {boolean}
 */
export function isIgnoredMediaDirName (dirName, { depth = 1 } = {}) {
  const clean = String(dirName || '').trim().toLowerCase()
  if (!clean) return false
  if (ALWAYS_IGNORED_MEDIA_DIRS.has(clean)) return true
  return depth >= 1 && NESTED_IGNORED_MEDIA_DIRS.has(clean)
}

/**
 * Whether any folder segment of `filePath` (strictly below `rootPath` when provided) is an ignored
 * utility/extras directory.
 * @param {string} filePath
 * @param {string} [rootPath]
 * @returns {boolean}
 */
export function isIgnoredMediaPath (filePath, rootPath = '') {
  const norm = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '')
  let rel = norm(filePath)
  const root = norm(rootPath)
  if (root) {
    const lowRel = rel.toLowerCase()
    const lowRoot = root.toLowerCase()
    if (lowRel.startsWith(lowRoot + '/')) rel = rel.slice(root.length + 1)
  }
  const parts = rel.split('/').filter(Boolean)
  // Check parent directory segments only (not the filename itself)
  for (let i = 0; i < parts.length - 1; i++) {
    if (isIgnoredMediaDirName(parts[i], { depth: i })) return true
  }
  return false
}

/**
 * Whether a folder name is a standard season/specials subfolder (`Season 01`, `S02`, `Specials`, etc.).
 * @param {string} name
 * @returns {boolean}
 */
export function isSeasonSubfolder (name) {
  const clean = String(name || '').trim()
  return Boolean(clean && SEASON_DIR_RX.test(clean))
}

/**
 * Extract the numeric season from a season subfolder name (`Season 02` -> 2, `Specials` -> 0), or null.
 * @param {string} name
 * @returns {number | null}
 */
export function seasonNumberFromFolder (name) {
  const clean = String(name || '').trim()
  if (!clean) return null
  if (/^(?:specials?|ova|ovas|sp|sps)$/i.test(clean)) return 0
  const m = /^(?:season[\s._-]*(\d{1,3})|s(\d{1,3}))$/i.exec(clean)
  if (!m) return null
  const num = Number(m[1] ?? m[2])
  return Number.isInteger(num) && num >= 0 ? num : null
}

/**
 * Derive a synthetic filename probe from the containing show folder(s) for Jellyfin/Plex/Emby layouts
 * (`Show Name/Season 02/S02E03.mkv` -> `Show Name S02 - 01.mkv`, `Show Name/Season 01/...` -> `Show Name - 01.mkv`).
 * Falls back to the immediate parent folder for flat Taiga-style layouts (`Show Name/01.mkv`).
 *
 * @param {string} filePath
 * @returns {{ showFolder: string, season: number | null, probeName: string } | null}
 */
export function showProbeFromPath (filePath) {
  const parts = String(filePath || '').replace(/\\/g, '/').split('/').filter(Boolean)
  if (parts.length < 2) return null
  // Drop filename; ignore drive letters like "D:" when walking upwards.
  const dirs = parts.slice(0, -1).filter((seg) => !/^[a-zA-Z]:$/.test(seg))
  if (!dirs.length) return null

  let idx = dirs.length - 1
  let season = null
  if (isSeasonSubfolder(dirs[idx])) {
    season = seasonNumberFromFolder(dirs[idx])
    idx--
  }
  if (idx < 0) return null
  const showFolder = dirs[idx].trim()
  if (!showFolder || isIgnoredMediaDirName(showFolder)) return null
  const seasonSuffix = season != null && season > 1 ? ` S${String(season).padStart(2, '0')}` : ''
  return {
    showFolder,
    season,
    probeName: `${showFolder}${seasonSuffix} - 01.mkv`
  }
}

const SEQUEL_SUFFIX_RX = /^(?!(?:2\.0|5\.1|7\.1)(?:$|[\s._\-\[\(]))(?:\d+(?:st|nd|rd|th)?|s\d{1,2}\s*e\d{1,4}|(?:ii|iii|iv|v|vi)|(?:part|season|cour|vol|volume|movie|film|chapter|episode|ep)[\s._-]*\d+)(?:$|[\s._\-\[\(])/i
const EPISODE_MARKER_IN_REST_RX = /(?:^|[\s._\-[(])(?:s\d{1,2}\s*e\d{1,4}|ep\.?\s*\d{1,4}|episode[\s._-]*\d{1,4})(?=$|[\s._\-\])])|[\s._]-[\s._]\d{1,4}(?:v\d+)?(?=$|[\s._\-\[\(])/i

/** Languages subtitles come in, beside those of `LANGUAGE_MAP`. */
const SUBTITLE_LANGUAGES = new Set('vi vie ar ara th tha id ind tr tur ms may msa nl nld dut sv swe no nor nob da dan fi fin el gre ell ro rum ron he heb hi hin bg bul hr hrv ca cat'.split(' '))
const TRACK_TAGS = '(?:[._ -](?:default|forced|sdh|cc|hi|full|signs|\\d{1,2}))*$'
const VIETNAMESE_RX = new RegExp(`^vi${TRACK_TAGS}`, 'i')
const NUMBERED_TRACK_RX = new RegExp(`^(\\d{1,2})[._ ]([a-z]{2,3})${TRACK_TAGS}`, 'i')

/**
 * Whether what follows a video's name only says which track a file is, where it could be read as a sequel's number: "Show - 01.vi"
 * (Vietnamese, not VI) and "Show - 01.2.eng" (its second track). After a space or "_" a film's name goes on ("Movie 2.eng", "Movie VI"),
 * an episode's does not. "Show - 05.5.eng" is the recap between 5 and 6.
 * @param {string} videoStem @param {string} sep @param {string} rest
 */
function isTrackSuffix (videoStem, sep, rest) {
  if (sep !== '.' && !EPISODE_MARKER_IN_REST_RX.test(videoStem)) return false
  if (VIETNAMESE_RX.test(rest)) return true
  const track = NUMBERED_TRACK_RX.exec(rest)
  const language = track?.[2].toLowerCase()
  return !!track && (!!LANGUAGE_MAP[language] || SUBTITLE_LANGUAGES.has(language)) && !(track[1] === '5' && /\d$/.test(videoStem))
}

/**
 * Whether a sidecar subtitle/audio stem matches a video stem without matching a sequel or different series
 * (e.g. `Movie.mkv` matches `Movie.pol.m4a` and `Movie [VPL].m4a`, NOT `Movie 2.pol.m4a`, `Naruto Shippuden - 05.pol.m4a`, or `Naruto S02E03.pol.m4a`).
 * @param {string} videoStemLower
 * @param {string} sidecarStemLower
 * @returns {boolean}
 */
export function isSidecarStemMatch (videoStemLower, sidecarStemLower) {
  if (!videoStemLower || !sidecarStemLower) return false
  if (sidecarStemLower === videoStemLower) return true
  if (!sidecarStemLower.startsWith(videoStemLower)) return false
  const sep = sidecarStemLower[videoStemLower.length]
  if (sep !== '.' && sep !== ' ' && sep !== '_') return false
  const afterSep = sidecarStemLower.slice(videoStemLower.length + 1).replace(/^[\s._-]+/, '')
  if (!afterSep) return true
  if (SEQUEL_SUFFIX_RX.test(afterSep) && !isTrackSuffix(videoStemLower, sep, afterSep)) return false
  // If the video stem itself has no episode marker, reject a space/underscore suffix that introduces one
  // (e.g. `Naruto.mkv` must not match `Naruto Shippuden - 05.pol.m4a`).
  if ((sep === ' ' || sep === '_') && !EPISODE_MARKER_IN_REST_RX.test(videoStemLower) && EPISODE_MARKER_IN_REST_RX.test(afterSep)) {
    return false
  }
  return true
}

/**
 * Extract lightweight season/episode hints from a media filename (`S01E05`, `E05`, ` - 05 `, etc.).
 * Used to pair sibling sidecar audio files with videos from different release groups in the same folder.
 *
 * @param {string} fileName
 * @returns {{ season: number | null, episode: number | null }}
 */
const KNOWN_MEDIA_EXT_RX = /\.(?:mkv|mp4|webm|avi|mov|m4v|ts|m2ts|wmv|flv|m4a|mka|aac|flac|opus|ogg|mp3|ac3|eac3|dts|wav|ass|ssa|srt|vtt|sub|idx|sup)$/i

export function extractEpisodeHint (fileName) {
  const name = String(fileName || '').replace(KNOWN_MEDIA_EXT_RX, '')
  if (!name) return { season: null, episode: null }
  const sxe = /(?:^|[\s._\-[(])S(\d{1,2})\s*E(\d{1,4})(?!\.\d)(?:v\d+)?(?=$|[\s._\-\])])/i.exec(name)
  if (sxe) {
    return { season: Number(sxe[1]), episode: Number(sxe[2]) }
  }
  const standaloneSeasonMatch = /(?:^|[\s._\-[(])(?:S(\d{1,2})|Season[\s._-]*(\d{1,2})|(\d{1,2})(?:nd|rd|th)[\s._-]+Season)(?=$|[\s._\-\])])/i.exec(name)
  const standaloneSeason = standaloneSeasonMatch
    ? Number(standaloneSeasonMatch[1] ?? standaloneSeasonMatch[2] ?? standaloneSeasonMatch[3])
    : null
  const epWord = /(?:^|[\s._\-[(])(?:EP|Episode)[\s._-]*(\d{1,4})(?!\.\d)(?:v\d+)?(?=$|[\s._\-\])])/i.exec(name)
  if (epWord) {
    return { season: standaloneSeason, episode: Number(epWord[1]) }
  }
  const dashEp = /[\s._]-[\s._](\d{1,4})(?!\.\d)(?:v\d+)?(?:\s|$|[\[(._-])/.exec(name)
  if (dashEp) {
    return { season: standaloneSeason, episode: Number(dashEp[1]) }
  }
  return { season: standaloneSeason, episode: null }
}

/**
 * Parse language, group, and display label metadata from a sidecar audio filename such as
 * `My Gift Lvl 9999 Unlimited Gacha - S01E01 - Zdrada i odsiecz [VPL].pol.m4a`.
 *
 * @param {string} fileName
 * @returns {{
 *   language: string,
 *   languageLabel: string,
 *   group: string,
 *   label: string,
 *   season: number | null,
 *   episode: number | null,
 *   ext: string
 * }}
 */
export function parseAudioTrackMeta (fileName) {
  const base = String(fileName || '').split(/[\\/]/).pop() || ''
  const dotIdx = base.lastIndexOf('.')
  const ext = dotIdx > 0 ? base.slice(dotIdx).toLowerCase() : ''
  const stem = dotIdx > 0 ? base.slice(0, dotIdx) : base

  let language = ''
  let languageLabel = ''
  let langIdx = -1
  // Inspect only trailing dot-delimited audio tags right before the extension (e.g. `.default.pol`, `.vpl`, `.pl`, `.eng`),
  // stopping as soon as a non-tag segment is hit so words in dot-separated titles (`Is.It.Wrong.S01E01.m4a`) are never misread.
  const rawDotParts = stem.split('.').map((t) => t.trim()).filter(Boolean)
  const dotParts = rawDotParts.map((t) => t.toLowerCase())
  const TRAILING_AUX_TAGS = new Set(['default', 'forced', 'sdh', 'cc', 'hi', 'dub', 'dubbed', 'audio', 'track', 'commentary'])
  for (let i = dotParts.length - 1; i >= 1; i--) {
    const tag = dotParts[i]
    const hit = LANGUAGE_MAP[tag]
    if (hit) {
      language = hit.code
      languageLabel = hit.label
      langIdx = i
      break
    }
    if (!TRAILING_AUX_TAGS.has(tag)) break
  }

  // Prefer Jellyfin-standard dot-delimited track title right before the language code (e.g. `Episode.VPL.pol.m4a`),
  // falling back to a bracketed group/dub tag (e.g. `[VPL]`, `[Dub]`, `[Lektor]`).
  let group = ''
  if (langIdx >= 2) {
    const candidate = rawDotParts[langIdx - 1]
    const low = candidate.toLowerCase()
    const isNoise = TRAILING_AUX_TAGS.has(low) ||
      (Boolean(LANGUAGE_MAP[low]) && low !== 'vpl') ||
      /[\[\]()]/.test(candidate) ||
      /^(?:s\d{1,2}e\d{1,4}|ep?\d{1,4}|\d{1,4}|1080p|720p|480p|2160p|4k|hevc|x265|x264|avc|h264|h265|aac|flac|opus|mp3|m4a|ddp|ac3|web-?dl|webrip|bluray|bdrip|remux)$/i.test(low)
    if (!isNoise && candidate.length >= 2 && candidate.length <= 24 && !candidate.includes(' - ')) {
      group = candidate
    }
  }
  if (!group) {
    const brackets = [...stem.matchAll(/\[([^\]]{1,40})\]/g)].map((m) => m[1].trim()).filter(Boolean)
    for (const tag of brackets) {
      if (/^[0-9a-f]{8}$/i.test(tag)) continue // CRC32
      if (/^(?:1080p|720p|480p|2160p|4k|aac|flac|opus|mp3|m4a|stereo|5\.1|2\.0)$/i.test(tag)) continue
      group = tag
      break
    }
  }

  if (!language && group) {
    const hit = LANGUAGE_MAP[group.toLowerCase()]
    if (hit) {
      language = hit.code
      languageLabel = hit.label
    }
  }

  const { season, episode } = extractEpisodeHint(stem)
  const parts = []
  if (languageLabel) parts.push(languageLabel)
  if (group && group.toLowerCase() !== languageLabel.toLowerCase()) parts.push(group)
  const label = parts.length ? parts.join(' · ') : (stem || 'External audio')

  return {
    language,
    languageLabel,
    group,
    label,
    season,
    episode,
    ext
  }
}

/**
 * Normalize an audio track filename to a synthetic `.mkv` name for AnimeResolver / Anitomy parsing
 * (strips trailing `.pol`/`.vpl`/`.default` language tags so Anitomy parses title + S01E01 cleanly).
 * @param {string} fileName
 * @returns {string}
 */
export function audioFileProbeName (fileName) {
  const base = String(fileName || '').split(/[\\/]/).pop() || ''
  const withoutExt = base.replace(/\.[^.]{1,5}$/, '')
  const cleaned = withoutExt.replace(/\.(?:default|forced|sdh|cc|hi|vpl|pol|pl|eng|en|jpn|ja|jp|ger|deu|de|fre|fra|fr|spa|es|por|pt|ita|it|rus|ru|kor|ko|chi|zho|zh|ukr|uk|cze|cs|hun|hu)(?=\.|$)/gi, '')
  return `${cleaned.trim() || withoutExt || 'audio'}.mkv`
}

const SOUNDTRACK_EXACT_DIR_RX = /^(?:ost|soundtracks?|original[\s._-]*soundtracks?|bgm|music|theme[\s._-]*music|albums?|singles?|character[\s._-]*songs?)$/i
const SOUNDTRACK_TAG_DIR_RX = /\b(?:ost|soundtracks?|original[\s._-]*soundtracks?|bgm|character[\s._-]*songs?)\b/i
const SOUNDTRACK_FILE_RX = /\b(?:ost|soundtrack|bgm|main[\s._-]*theme|ending[\s._-]*theme|opening[\s._-]*theme|character[\s._-]*song|insert[\s._-]*song|instrumental|off[\s._-]*vocal|tv[\s._-]*size|op\d+|ed\d+)\b/i
const EXPLICIT_DUB_OR_EP_RX = /(?:^|[\s._\-[(])S\d{1,2}\s*E\d{1,4}(?:v\d+)?(?=$|[\s._\-\])])|\.(?:pol|pl|vpl|eng|en|jpn|ja|ger|deu|fre|fra|spa|por|ita|rus|kor|chi|ukr|cze|hun)\.[a-z0-9]{2,5}$/i

/**
 * Whether an audio file path looks like music/soundtrack (OST, BGM, theme song) rather than an episode dub track.
 * Inspects directory segments strictly below `rootPath` (when provided) and the filename itself, without
 * false-positiving on show titles like `White Album 2` or explicitly tagged episode dubs (`S01E05 ... .pol.m4a`).
 * @param {string} filePath
 * @param {string} [rootPath]
 * @returns {boolean}
 */
export function isSoundtrackAudioPath (filePath, rootPath = '') {
  const norm = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '')
  let rel = norm(filePath)
  const root = norm(rootPath)
  if (root) {
    const lowRel = rel.toLowerCase()
    const lowRoot = root.toLowerCase()
    if (lowRel.startsWith(lowRoot + '/')) rel = rel.slice(root.length + 1)
  }
  const parts = rel.split('/').filter(Boolean)
  if (!parts.length) return false
  const fileName = parts[parts.length - 1]
  // Check parent directory segments strictly under the library root (skip drive letters).
  for (let i = 0; i < parts.length - 1; i++) {
    const seg = parts[i].trim()
    if (!seg || /^[a-zA-Z]:$/.test(seg)) continue
    if (SOUNDTRACK_EXACT_DIR_RX.test(seg) || SOUNDTRACK_TAG_DIR_RX.test(seg)) return true
  }
  if (!EXPLICIT_DUB_OR_EP_RX.test(fileName) && SOUNDTRACK_FILE_RX.test(fileName)) return true
  return false
}
