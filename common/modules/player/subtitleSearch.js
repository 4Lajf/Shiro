/**
 * Online anime subtitle search & download helper for Shiro's libmpv player.
 * Supports anime-capable subtitle sources:
 * - AnimeTosho JSON feed (keyless; muxed English / multi-lang `.ass`/`.srt` fansub attachments)
 * - OpenSubtitles v3 (keyless; broad multi-language anime coverage via IMDb ID + season/episode, incl. Polish, Spanish, etc.)
 * - SubDL API (`https://api.subdl.com/api/v1/subtitles`, optional free API key; release-aware multi-language anime subs in `.zip`)
 * - Jimaku API (`https://jimaku.cc/api`, optional user API key; gold standard for Japanese anime subs for Dual Subtitles)
 *
 * Pure ES module with injectable `fetchImpl` and zero Node/browser-only dependencies so it is directly unit-testable in Node.
 */
import { decodeSubtitleBytes } from './subtitleEncoding.js'
import { inflateRawBytes, gunzipBytes } from './inflateRaw.js'

const SUB_FILE_RX = /\.(ass|ssa|srt|vtt)(\.xz|\.gz)?$/i
const PLAIN_SUB_EXT_RX = /\.(ass|ssa|srt|vtt)$/i
const MAX_SUBTITLE_BYTES = 15 * 1024 * 1024
const FETCH_TIMEOUT_MS = 15_000
const OPENSUBTITLES_V3_BASE = 'https://opensubtitles-v3.strem.io'
const SUBDL_API_BASE = 'https://api.subdl.com/api/v1/subtitles'
const SUBDL_DL_BASE = 'https://dl.subdl.com'

/**
 * Canonical language table mapping Shiro's `settings.subtitleLanguage` codes
 * to OpenSubtitles v3 (ISO-639-2), SubDL (2-letter/region), display tags, and common aliases.
 */
const LANG_SPECS = [
  { canonical: 'eng', tag: 'EN', label: 'English', os: ['eng'], subdl: ['EN'], aliases: ['en', 'eng', 'english'] },
  { canonical: 'pol', tag: 'PL', label: 'Polish', os: ['pol'], subdl: ['PL'], aliases: ['pl', 'pol', 'polish', 'polski'] },
  { canonical: 'jpn', tag: 'JA', label: 'Japanese', os: ['jpn'], subdl: ['JA'], aliases: ['ja', 'jp', 'jpn', 'japanese'] },
  { canonical: 'spa', tag: 'ES', label: 'Spanish', os: ['spa', 'spl'], subdl: ['ES'], aliases: ['es', 'spa', 'spl', 'spanish', 'espanol', 'español'] },
  { canonical: 'lat', tag: 'ES-LA', label: 'Spanish (LA)', os: ['spa', 'spl'], subdl: ['ES'], aliases: ['lat', 'es-la', 'es-419', 'spanish_latin'] },
  { canonical: 'por', tag: 'PT', label: 'Portuguese', os: ['pob', 'por'], subdl: ['BR_PT', 'PT'], aliases: ['pt', 'por', 'pob', 'pt-br', 'br_pt', 'portuguese', 'brazilian', 'brazilian_portuguese'] },
  { canonical: 'fre', tag: 'FR', label: 'French', os: ['fra', 'fre'], subdl: ['FR'], aliases: ['fr', 'fre', 'fra', 'french', 'français'] },
  { canonical: 'ger', tag: 'DE', label: 'German', os: ['deu', 'ger'], subdl: ['DE'], aliases: ['de', 'ger', 'deu', 'german', 'deutsch'] },
  { canonical: 'ita', tag: 'IT', label: 'Italian', os: ['ita'], subdl: ['IT'], aliases: ['it', 'ita', 'italian', 'italiano'] },
  { canonical: 'rus', tag: 'RU', label: 'Russian', os: ['rus'], subdl: ['RU'], aliases: ['ru', 'rus', 'russian'] },
  { canonical: 'chi', tag: 'ZH', label: 'Chinese', os: ['zho', 'zht', 'chi', 'zhc'], subdl: ['ZH_BG', 'ZH'], aliases: ['zh', 'chi', 'zho', 'zht', 'zhc', 'zh_bg', 'chinese'] },
  { canonical: 'kor', tag: 'KO', label: 'Korean', os: ['kor'], subdl: ['KO'], aliases: ['ko', 'kor', 'korean'] },
  { canonical: 'ara', tag: 'AR', label: 'Arabic', os: ['ara'], subdl: ['AR'], aliases: ['ar', 'ara', 'arabic'] },
  { canonical: 'idn', tag: 'ID', label: 'Indonesian', os: ['ind', 'idn'], subdl: ['ID'], aliases: ['id', 'idn', 'ind', 'indonesian'] },
  { canonical: 'dut', tag: 'NL', label: 'Dutch', os: ['nld', 'dut'], subdl: ['NL'], aliases: ['nl', 'dut', 'nld', 'dutch'] },
  { canonical: 'cze', tag: 'CS', label: 'Czech', os: ['ces', 'cze'], subdl: ['CS'], aliases: ['cs', 'cz', 'cze', 'ces', 'czech'] },
  { canonical: 'slo', tag: 'SK', label: 'Slovak', os: ['slk', 'slo'], subdl: ['SK'], aliases: ['sk', 'slo', 'slk', 'slovak'] },
  { canonical: 'hun', tag: 'HU', label: 'Hungarian', os: ['hun'], subdl: ['HU'], aliases: ['hu', 'hun', 'hungarian'] },
  { canonical: 'rum', tag: 'RO', label: 'Romanian', os: ['ron', 'rum'], subdl: ['RO'], aliases: ['ro', 'rum', 'ron', 'romanian'] },
  { canonical: 'gre', tag: 'EL', label: 'Greek', os: ['ell', 'gre'], subdl: ['EL'], aliases: ['el', 'gr', 'gre', 'ell', 'greek'] },
  { canonical: 'fin', tag: 'FI', label: 'Finnish', os: ['fin'], subdl: ['FI'], aliases: ['fi', 'fin', 'finnish'] },
  { canonical: 'swe', tag: 'SV', label: 'Swedish', os: ['swe'], subdl: ['SV'], aliases: ['sv', 'swe', 'swedish'] },
  { canonical: 'nor', tag: 'NO', label: 'Norwegian', os: ['nor', 'nob'], subdl: ['NO'], aliases: ['no', 'nb', 'nor', 'nob', 'norwegian'] },
  { canonical: 'dan', tag: 'DA', label: 'Danish', os: ['dan'], subdl: ['DA'], aliases: ['da', 'dan', 'danish'] },
  { canonical: 'tur', tag: 'TR', label: 'Turkish', os: ['tur'], subdl: ['TR'], aliases: ['tr', 'tur', 'turkish'] },
  { canonical: 'vie', tag: 'VI', label: 'Vietnamese', os: ['vie'], subdl: ['VI'], aliases: ['vi', 'vie', 'vietnamese'] },
  { canonical: 'ukr', tag: 'UK', label: 'Ukrainian', os: ['ukr'], subdl: ['UK'], aliases: ['uk', 'ukr', 'ukrainian'] },
  { canonical: 'ben', tag: 'BN', label: 'Bengali', os: ['ben'], subdl: ['BN'], aliases: ['bn', 'ben', 'bengali'] },
  { canonical: 'hin', tag: 'HI', label: 'Hindi', os: ['hin'], subdl: ['HI'], aliases: ['hi', 'hin', 'hindi'] },
  { canonical: 'tha', tag: 'TH', label: 'Thai', os: ['tha'], subdl: ['TH'], aliases: ['th', 'tha', 'thai'] },
  { canonical: 'heb', tag: 'HE', label: 'Hebrew', os: ['heb'], subdl: ['HE'], aliases: ['he', 'heb', 'hebrew'] },
  { canonical: 'per', tag: 'FA', label: 'Persian', os: ['per', 'fas'], subdl: ['FA'], aliases: ['fa', 'per', 'fas', 'persian', 'farsi'] },
  { canonical: 'bul', tag: 'BG', label: 'Bulgarian', os: ['bul'], subdl: ['BG'], aliases: ['bg', 'bul', 'bulgarian'] },
  { canonical: 'hrv', tag: 'HR', label: 'Croatian', os: ['hrv'], subdl: ['HR'], aliases: ['hr', 'hrv', 'croatian'] },
  { canonical: 'srp', tag: 'SR', label: 'Serbian', os: ['srp', 'scc'], subdl: ['SR'], aliases: ['sr', 'srp', 'scc', 'serbian'] },
  { canonical: 'msa', tag: 'MS', label: 'Malay', os: ['msa', 'may'], subdl: ['MS'], aliases: ['ms', 'msa', 'may', 'malay'] }
]

export const SUBTITLE_SEARCH_LANGUAGES = Object.freeze(
  LANG_SPECS.map(({ canonical, tag, label }) => Object.freeze({ code: canonical, tag, label }))
)

const LANG_BY_ALIAS = new Map()
for (const spec of LANG_SPECS) {
  LANG_BY_ALIAS.set(spec.canonical, spec)
  for (const a of spec.aliases) LANG_BY_ALIAS.set(a.toLowerCase(), spec)
}

/**
 * Normalize any subtitle language code or name into Shiro's canonical spec.
 * @param {string | null | undefined} raw
 */
export function normalizeSubtitleLang (raw) {
  const clean = String(raw || '').trim().toLowerCase().replace(/\s+/g, '_')
  if (!clean) return null
  const direct = LANG_BY_ALIAS.get(clean)
  if (direct) return direct
  const prefix = clean.split(/[-_]/)[0]
  if (prefix && LANG_BY_ALIAS.has(prefix)) return LANG_BY_ALIAS.get(prefix)
  const fallbackTag = clean.replace(/[^a-z]/g, '').slice(0, 3).toUpperCase() || 'SUB'
  return { canonical: clean.slice(0, 8), tag: fallbackTag, os: [clean], subdl: [fallbackTag.slice(0, 2)] }
}

/**
 * Resolve IMDb/TMDB IDs and TVDB/TMDB season+episode numbers from an `ani.zip` mappings payload.
 * Correctly handles multi-season anime (e.g. Solo Leveling S2 ep 1 -> season 2, episode 1) and movies.
 * @param {any} mappings
 * @param {number | null} [episode]
 * @param {string} [mediaFormat]
 */
export function resolveExternalIdsFromMappings (mappings, episode = null, mediaFormat = '') {
  const mapObj = mappings?.mappings && typeof mappings.mappings === 'object' ? mappings.mappings : (mappings || {})
  const rawImdb = String(mapObj?.imdb_id || '').trim().toLowerCase()
  const imdbId = /^tt\d{5,10}$/.test(rawImdb) ? rawImdb : ''
  const rawTmdb = Number(mapObj?.themoviedb_id)
  const tmdbId = Number.isSafeInteger(rawTmdb) && rawTmdb > 0 ? rawTmdb : null
  const rawType = String(mapObj?.type || mediaFormat || '').toUpperCase()
  const isMovie = rawType === 'MOVIE'

  const epNum = episode != null && Number.isFinite(Number(episode)) && Number(episode) >= 0 ? Math.trunc(Number(episode)) : null
  let seasonNumber = isMovie ? null : 1
  let episodeNumber = isMovie ? null : epNum

  if (!isMovie && epNum != null && mappings?.episodes && typeof mappings.episodes === 'object') {
    const epRow = mappings.episodes[String(epNum)] || mappings.episodes[epNum]
    if (epRow && typeof epRow === 'object') {
      const sNum = Number(epRow.seasonNumber)
      const eNum = Number(epRow.episodeNumber)
      // A prologue (episode 0) is often a special there: season 0.
      if (Number.isSafeInteger(sNum) && (sNum > 0 || (sNum === 0 && epNum === 0 && epRow.seasonNumber != null && eNum > 0))) seasonNumber = sNum
      if (Number.isSafeInteger(eNum) && eNum > 0) episodeNumber = eNum
    }
  }

  return { imdbId, tmdbId, isMovie, seasonNumber, episodeNumber }
}

/** A file name without the numbers that are no episode: its season ("S02", "Season 2"), colour depth ("10bit", "Hi10P"), sound ("5.1") and codec ("H.264"). */
function withoutOtherNumbers (name) {
  return String(name || '')
    .replace(/(^|[^a-z0-9])(?:s|season[\s._-]*)\d{1,2}(?!\d)/gi, '$1 ')
    .replace(/(^|[^a-z0-9])(?:(?:8|10|12)[\s._-]?bits?|hi10p?|[hx][\s._-]?26[45])(?![a-z0-9])/gi, '$1 ')
    .replace(/(^|[^0-9])[1257]\.[01](?![0-9])/g, '$1 ')
}

function matchesEpisodeNumber (name, epNum) {
  if (epNum == null || !Number.isFinite(Number(epNum))) return false
  const n = Math.trunc(Number(epNum))
  const pad = String(n).padStart(2, '0')
  const text = withoutOtherNumbers(name).replace(/\d{2,}\.5(?!\d)/g, ' ') // 05.5 is not episode 5
  return (
    new RegExp(`(?:^|[^0-9])(?:e|ep|episode)[\\s._-]*0*${n}(?:[^0-9]|$)`, 'i').test(text) ||
    new RegExp(`(?:^|[\\s._\\-\\[])0*${n}(?:v\\d)?(?:[\\s._\\-\\]]|\\.(?:ass|ssa|srt|vtt)$)`, 'i').test(text) ||
    new RegExp(`(?:^|[^0-9])0*${pad}(?:[^0-9]|$)`).test(text)
  )
}

/** The season a path in a pack states ("S02E05", "Season 2/05", "2x05"), or null. */
function seasonOfPath (path) {
  const stated = String(path || '').match(/(?:^|[^a-z0-9])(?:s|season[\s._-]*)(\d{1,2})(?!\d)|(?:^|[^a-z0-9])(\d{1,2})x\d{2}(?!\d)/i)
  return stated ? Number(stated[1] || stated[2]) : null
}

/**
 * The files of a pack by what tells them apart: a number every one of them has ("Show 2 - 05", "1080p") is the title's or the release's.
 * @param {string[]} names @param {(number | null)[]} [asked] the episode's numbers: one of them that all share is the episode, not the title's
 * @returns {{ names: string[], isNumbered: boolean, leads: (number | null)[] | null }} `isNumbered`: the files are several episodes, not
 *   one film or one episode in several versions. `leads`: each file's episode, where the first number of every name counts them: a
 *   number behind it is the episode title's ("01 - 2 Friends"). Null where that cannot be told.
 */
function episodeNamesOfPack (names, asked = []) {
  const plain = names.map((name) => withoutOtherNumbers(name)
    .replace(/\[[0-9a-f]{8}\]/gi, ' ')
    .replace(/(^|[^0-9])(?:19|20)\d{2}(?![0-9])|(^|[^0-9])\d{3,4}p(?![a-z0-9])/gi, '$1$2 ')
    .replace(/(^|[^a-z])(?:cd|dis[ck])[\s._-]?\d(?!\d)|\(\d\)(?=\.[a-z]+$)/gi, '$1 ')
    .replace(/(^|[^a-z0-9])(?:e?ac-?3|mp[34]|\d+(?:\.\d+)?[\s._-]?fps)(?![a-z0-9])/gi, '$1 '))
  const numbersOf = (name) => name.replace(/v\d(?!\d)/gi, ' ').match(/\d{2,}\.5(?!\d)|\d+/g) || []
  const numbers = plain.map(numbersOf)
  const differ = numbers.some((list) => list.join() !== numbers[0].join())
  const common = differ ? [...new Set(numbers[0])].filter((number) => numbers.every((list) => list.includes(number))) : []
  // Where nothing would be left of a file, the number they share is the episode; not where most have one of their own beside it, and the
  // odd one is an extra ("Mob Psycho 100 - 01" to "- 12" and "Mob Psycho 100 OVA").
  const further = numbers.filter((list) => list.length > common.length)
  const isOfTitle = further.length === numbers.length || (new Set(further.map(String)).size > 1 && further.length * 2 > numbers.length &&
    !common.some((number) => asked.some((episode) => episode != null && Number(episode) === Number(number))))
  const shared = isOfTitle ? common : []
  const own = plain.map((name) => shared.reduce((text, number) => text.replace(new RegExp(`(^|[^0-9])${number}(?![0-9])`), '$1 '), name))
  const leads = own.map((name) => numbersOf(name)[0]).map((number) => number == null ? null : Number(number))
  const different = new Set(leads).size
  const isCounted = different > 1 && !leads.includes(null) && different === new Set(own.map((name) => name.replace(/(?:\.[a-z]{2,4})+$/i, ''))).size
  return {
    names: own,
    leads: isCounted ? leads : null,
    isNumbered: different === 1 && leads[0] != null ? false : differ || plain.some((name) => /(?:^|[^a-z])(?:e|ep|episode)[\s._-]*\d/i.test(name))
  }
}

async function readStreamBytesWithCap (stream, maxBytes) {
  const reader = stream.getReader()
  const chunks = []
  let total = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (!value?.byteLength) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        return { ok: false, error: 'Subtitle file exceeds 15 MB limit' }
      }
      chunks.push(value)
    }
    const out = new Uint8Array(total)
    let offset = 0
    for (const c of chunks) {
      out.set(c, offset)
      offset += c.byteLength
    }
    return { ok: true, bytes: out }
  } catch (err) {
    await reader.cancel().catch(() => {})
    throw err
  } finally {
    try { reader.releaseLock() } catch {}
  }
}

/**
 * Pure-JS ZIP subtitle archive extractor supporting Stored (0) and Deflate (8) entries.
 * Enforces `MAX_SUBTITLE_BYTES` before and during decompression to guard against zip bombs.
 * @param {Uint8Array} bytes
 * A pack of episodes without the wanted one is refused; a film, a single episode, or files that carry no episode number, are taken as they are.
 * @param {{ episode?: number | null, otherEpisode?: number | null, season?: number | null, isFilm?: boolean }} [opts] `otherEpisode`: the
 *   same episode as another site counts it; `season`: the one `episode` is counted in; `isFilm`: its numbers count no episodes
 * @returns {Promise<{ ok: boolean, content?: string, filename?: string, error?: string }>}
 */
export async function extractSubtitleFromZip (bytes, { episode = null, otherEpisode = null, season = null, isFilm = false } = {}) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 22) {
    return { ok: false, error: 'Invalid ZIP archive' }
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const minEocdOffset = Math.max(0, bytes.byteLength - 65557)
  let eocdOffset = -1
  for (let i = bytes.byteLength - 22; i >= minEocdOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i
      break
    }
  }
  if (eocdOffset < 0) return { ok: false, error: 'Corrupt ZIP archive (missing directory)' }

  const entryCount = view.getUint16(eocdOffset + 10, true)
  const cdSize = view.getUint32(eocdOffset + 12, true)
  const cdOffset = view.getUint32(eocdOffset + 16, true)
  if (cdOffset + cdSize > bytes.byteLength) {
    return { ok: false, error: 'Corrupt ZIP central directory' }
  }

  const nameDecoder = new TextDecoder('utf-8')
  const candidates = []
  let ptr = cdOffset
  const maxEntries = Math.min(entryCount, 2000)

  for (let i = 0; i < maxEntries && ptr + 46 <= cdOffset + cdSize; i++) {
    if (view.getUint32(ptr, true) !== 0x02014b50) break
    const method = view.getUint16(ptr + 10, true)
    const compSize = view.getUint32(ptr + 20, true)
    const uncompSize = view.getUint32(ptr + 24, true)
    const nameLen = view.getUint16(ptr + 28, true)
    const extraLen = view.getUint16(ptr + 30, true)
    const commentLen = view.getUint16(ptr + 32, true)
    const localHeaderOffset = view.getUint32(ptr + 42, true)
    const nameStart = ptr + 46
    const nextPtr = nameStart + nameLen + extraLen + commentLen
    if (nextPtr > cdOffset + cdSize) break

    const rawName = nameDecoder.decode(bytes.subarray(nameStart, nameStart + nameLen))
    ptr = nextPtr

    const baseName = rawName.split('/').pop() || rawName
    if (!rawName || rawName.endsWith('/') || rawName.startsWith('__MACOSX/') || baseName.startsWith('._')) continue
    if (!PLAIN_SUB_EXT_RX.test(baseName)) continue
    if (method !== 0 && method !== 8) continue
    if (uncompSize > MAX_SUBTITLE_BYTES || compSize > MAX_SUBTITLE_BYTES) continue

    let score = 0
    if (/\.(ass|ssa)$/i.test(baseName)) score += 20
    else if (/\.srt$/i.test(baseName)) score += 10
    else score += 5
    if (/\b(forced|signs|songs)\b/i.test(baseName)) score -= 50

    candidates.push({ rawName, baseName, method, compSize, uncompSize, localHeaderOffset, score, isWanted: false })
  }

  if (!candidates.length) {
    return { ok: false, error: 'ZIP archive contains no supported subtitle files' }
  }

  const pack = episodeNamesOfPack(candidates.map((file) => file.baseName), [episode, otherEpisode])
  // A name that counts two episodes ("01-02", "E01-E02", "E01E02") holds both.
  const isEpisode = (i, number) => pack.leads && number != null
    ? pack.leads[i] === Number(number) || new RegExp(`(?:^|[^0-9])0*${pack.leads[i]}(?:[-~](?:ep?)?|e)0*${Number(number)}(?![0-9])`, 'i').test(pack.names[i])
    : matchesEpisodeNumber(pack.names[i], number)
  candidates.forEach((file, i) => {
    const stated = seasonOfPath(file.rawName)
    const isOtherSeason = season != null && stated != null && stated !== Number(season)
    if (!isOtherSeason && isEpisode(i, episode)) file.score += 100
    else if (!(isOtherSeason && Number(otherEpisode) === Number(episode)) && isEpisode(i, otherEpisode)) file.score += 30
    else return
    file.isWanted = true
  })
  const isAsked = episode != null || otherEpisode != null
  if (isAsked && !isFilm && candidates.length > 1 && pack.isNumbered && !candidates.some((file) => file.isWanted)) {
    return { ok: false, error: 'This subtitle pack does not have this episode.' }
  }

  candidates.sort((a, b) => Number(b.isWanted) - Number(a.isWanted) || b.score - a.score || a.baseName.localeCompare(b.baseName))
  const pick = candidates[0]

  if (pick.localHeaderOffset + 30 > bytes.byteLength || view.getUint32(pick.localHeaderOffset, true) !== 0x04034b50) {
    return { ok: false, error: 'Corrupt ZIP entry header' }
  }
  const lfhNameLen = view.getUint16(pick.localHeaderOffset + 26, true)
  const lfhExtraLen = view.getUint16(pick.localHeaderOffset + 28, true)
  const dataStart = pick.localHeaderOffset + 30 + lfhNameLen + lfhExtraLen
  const dataEnd = dataStart + pick.compSize
  if (dataEnd > bytes.byteLength) {
    return { ok: false, error: 'Truncated ZIP entry data' }
  }

  const slice = bytes.subarray(dataStart, dataEnd)
  let extractedBytes
  if (pick.method === 0) {
    extractedBytes = slice
  } else {
    let inflated = null
    if (typeof DecompressionStream === 'function') {
      try {
        const inflateStream = new Blob([slice]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
        inflated = await readStreamBytesWithCap(inflateStream, MAX_SUBTITLE_BYTES)
      } catch {
        // Chromium 80-102 (LG webOS 22, older Android/Fire TV WebViews) supports DecompressionStream
        // for gzip/deflate but throws TypeError for 'deflate-raw' — fall back to pure-JS RFC 1951 inflate.
        inflated = null
      }
    }
    if (!inflated) {
      inflated = inflateRawBytes(slice, MAX_SUBTITLE_BYTES)
    }
    if (!inflated.ok) return inflated
    extractedBytes = inflated.bytes
  }

  const content = decodeSubtitleBytes(extractedBytes)
  if (!content || content.length > MAX_SUBTITLE_BYTES || content.includes('\0')) {
    return { ok: false, error: 'Extracted subtitle file is empty or binary' }
  }
  return { ok: true, content, filename: pick.baseName }
}

/**
 * Extract downloadable subtitle attachment candidates from an AnimeTosho JSON feed list.
 * @param {Array<any>} entries
 * @param {number | null} [episode]
 */
export function parseAnimeToshoAttachments (entries = [], episode = null) {
  const out = []
  const seen = new Set()
  const epNum = episode != null && Number.isFinite(Number(episode)) ? Number(episode) : null
  const pushCandidate = (rawUrl, rawLabel, idSuffix, size = 0, lang = 'eng') => {
    const url = String(rawUrl || '').trim()
    if (!url || !/^https?:\/\//i.test(url) || seen.has(url)) return
    // Accept plain-text subtitle files and gzip-compressed subtitle files (skip raw .7z/.xz archives that need external tools).
    if (!/\.(ass|ssa|srt|vtt)(\.gz)?($|\?)/i.test(url)) return
    seen.add(url)
    const ext = (url.match(/\.(ass|ssa|srt|vtt)(?=\.gz|$|\?)/i)?.[1] || 'ass').toLowerCase()
    const cleanTitle = String(rawLabel || '').trim()
    const spec = normalizeSubtitleLang(lang) || normalizeSubtitleLang('eng')
    out.push({
      id: `tosho:${idSuffix}`,
      source: 'AnimeTosho',
      name: `${cleanTitle.slice(0, 140) || `Episode ${epNum ?? ''}`}.${ext}`,
      label: cleanTitle.slice(0, 220) || 'AnimeTosho subtitle',
      format: ext.toUpperCase(),
      lang: spec.canonical,
      langTag: spec.tag,
      url,
      gzipped: /\.gz($|\?)/i.test(url),
      size: Number(size) || 0
    })
  }
  for (const item of Array.isArray(entries) ? entries : []) {
    if (!item || typeof item !== 'object') continue
    const title = String(item.title || '').trim()
    if (item.subtitles_url) {
      pushCandidate(item.subtitles_url, title, `${item.id || out.length}`, item.total_size)
    }
    if (Array.isArray(item.attachments)) {
      for (let i = 0; i < item.attachments.length; i++) {
        const att = item.attachments[i]
        pushCandidate(att?.url, att?.name || title, `${item.id || out.length}-a${i}`, att?.size || item.total_size, att?.lang)
      }
    }
    if (out.length >= 16) break
  }
  return out
}

/**
 * Normalize Jimaku file entries into Shiro subtitle search results, prioritizing the matching episode.
 * @param {Array<any>} files
 * @param {number | null} [episode]
 */
export function normalizeJimakuFiles (files = [], episode = null) {
  const epNum = episode != null && Number.isFinite(Number(episode)) ? Number(episode) : null
  const out = []
  for (const f of Array.isArray(files) ? files : []) {
    const name = String(f?.name || '').trim()
    const url = String(f?.url || '').trim()
    if (!name || !url || !/^https?:\/\//i.test(url)) continue
    if (!PLAIN_SUB_EXT_RX.test(name)) continue
    const matchesEp = epNum != null && new RegExp(`(?:^|[^0-9])0*${epNum}(?:[^0-9]|$)`).test(withoutOtherNumbers(name))
    const ext = (name.match(PLAIN_SUB_EXT_RX)?.[1] || 'srt').toUpperCase()
    out.push({
      id: `jimaku:${name}`,
      source: 'Jimaku',
      name,
      label: name,
      format: ext,
      lang: 'jpn',
      langTag: 'JA',
      url,
      size: Number(f?.size) || 0,
      matchesEp
    })
  }
  out.sort((a, b) => Number(b.matchesEp) - Number(a.matchesEp) || a.name.localeCompare(b.name))
  return out.slice(0, 20)
}

/**
 * Parse OpenSubtitles v3 (Stremio public endpoint) subtitle entries, prioritizing the user's preferred language.
 * @param {{ subtitles?: Array<any> } | Array<any>} payload
 * @param {{ preferredLang?: string, episode?: number | null, maxResults?: number }} [opts]
 */
export function parseOpenSubtitlesV3 (payload, { preferredLang = 'eng', episode = null, maxResults = 12 } = {}) {
  const rawList = Array.isArray(payload) ? payload : (Array.isArray(payload?.subtitles) ? payload.subtitles : [])
  const prefSpec = normalizeSubtitleLang(preferredLang)
  const prefOsSet = new Set(prefSpec?.os || [])
  const seen = new Set()

  const preferred = []
  const english = []
  const others = []

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue
    const url = String(item.url || '').trim()
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue
    seen.add(url)

    const rawLang = String(item.lang || '').trim().toLowerCase()
    const spec = normalizeSubtitleLang(rawLang) || normalizeSubtitleLang('eng')
    const rawFileName = String(item.subtitleFileName || item.movieReleaseName || item.label || '').trim()
    const baseLabel = rawFileName.replace(/\.(srt|ass|ssa|vtt|txt)$/i, '').trim() || `OpenSubtitles (${spec.tag})`
    const extMatch = rawFileName.match(/\.(ass|ssa|srt|vtt)$/i)
    const ext = extMatch ? extMatch[1].toLowerCase() : 'srt'
    const entry = {
      id: `opensubtitles:${item.id || seen.size}`,
      source: 'OpenSubtitles',
      name: `${baseLabel.slice(0, 140) || `Episode ${episode ?? ''}`}.${ext}`,
      label: baseLabel.slice(0, 220),
      format: ext.toUpperCase(),
      lang: spec.canonical,
      langTag: spec.tag,
      url,
      size: 0
    }

    const isPref = prefSpec && (spec.canonical === prefSpec.canonical || prefOsSet.has(rawLang))
    const isEng = spec.canonical === 'eng' || rawLang === 'eng'
    if (isPref) preferred.push(entry)
    else if (isEng) english.push(entry)
    else others.push(entry)
  }

  const out = []
  out.push(...preferred.slice(0, 6))
  if (prefSpec?.canonical !== 'eng') out.push(...english.slice(0, 4))
  if (out.length < 4) {
    // Keep one result per additional language as fallback when preferred language has few/no matches.
    const seenLangs = new Set(out.map((e) => e.lang))
    for (const item of others) {
      if (seenLangs.has(item.lang)) continue
      seenLangs.add(item.lang)
      out.push(item)
      if (out.length >= maxResults) break
    }
  }
  return out.slice(0, maxResults)
}

/**
 * Parse SubDL API v1 subtitle results into Shiro subtitle search candidates.
 * @param {{ subtitles?: Array<any> } | Array<any>} payload
 * @param {{ preferredLang?: string, episode?: number | null, season?: number | null, maxResults?: number }} [opts]
 */
export function parseSubdlResults (payload, { preferredLang = 'eng', episode = null, season = null, maxResults = 12 } = {}) {
  const rawList = Array.isArray(payload) ? payload : (Array.isArray(payload?.subtitles) ? payload.subtitles : [])
  const prefSpec = normalizeSubtitleLang(preferredLang)
  const epNum = episode != null && Number.isFinite(Number(episode)) ? Math.trunc(Number(episode)) : null
  const seen = new Set()
  const out = []

  for (let i = 0; i < rawList.length; i++) {
    const sub = rawList[i]
    if (!sub || typeof sub !== 'object') continue
    const rawUrl = String(sub.url || '').trim()
    if (!rawUrl) continue
    let url = ''
    if (rawUrl.startsWith('/')) {
      url = `${SUBDL_DL_BASE}${rawUrl}`
    } else if (/^https?:\/\//i.test(rawUrl)) {
      try {
        const host = new URL(rawUrl).hostname.toLowerCase()
        if (host === 'subdl.com' || host.endsWith('.subdl.com')) url = rawUrl
      } catch {}
    }
    if (!url || seen.has(url)) continue
    seen.add(url)

    const spec = normalizeSubtitleLang(sub.languageCode || sub.lang) || normalizeSubtitleLang('eng')
    const rawLabel = String(sub.release_name || sub.name || '').replace(/^SUBDL\.com::/i, '').trim()
    const cleanLabel = rawLabel.replace(/\.(zip|srt|ass|ssa|vtt)$/i, '').trim() || `SubDL (${spec.tag})`
    const fmt = String(sub.format || 'srt').toLowerCase()
    const ext = /^(ass|ssa|srt|vtt)$/.test(fmt) ? fmt : 'srt'
    const subEp = Number(sub.episode)
    const matchesEp = epNum != null && (
      (sub.episode != null && Number.isSafeInteger(subEp) && subEp === epNum) ||
      matchesEpisodeNumber(cleanLabel, epNum)
    )
    // A prologue or a special: the site may answer with the episodes of the season instead. Only what says it is the one is taken.
    if (epNum === 0 || season === 0) {
      const stated = sub.season ?? seasonOfPath(cleanLabel)
      if (!matchesEp || (season === 0 && (stated == null || Number(stated) !== 0))) continue
    }
    const isPref = Boolean(prefSpec && spec.canonical === prefSpec.canonical)

    out.push({
      id: `subdl:${sub.n_id || i}`,
      source: 'SubDL',
      name: `${cleanLabel.slice(0, 140) || `Episode ${epNum ?? ''}`}.${ext}`,
      label: cleanLabel.slice(0, 220),
      format: ext.toUpperCase(),
      lang: spec.canonical,
      langTag: spec.tag,
      url,
      isZip: /\.zip($|\?)/i.test(url),
      size: 0,
      episode: epNum,
      ...(season != null ? { season } : {}),
      matchesEp,
      _isPref: isPref
    })
  }

  out.sort((a, b) => Number(b._isPref) - Number(a._isPref) || Number(b.matchesEp) - Number(a.matchesEp))
  return out.slice(0, maxResults).map(({ _isPref, ...rest }) => rest)
}

/**
 * Search online anime-capable subtitle sources for `(anilistId, title, episode, preferredLang)`.
 * Skips general movie/TV-only sites with poor anime coverage (such as NapiProjekt).
 * @param {{
 *   anilistId?: number | null,
 *   title?: string,
 *   episode?: number | null,
 *   preferredLang?: string,
 *   imdbId?: string,
 *   tmdbId?: number | null,
 *   isMovie?: boolean,
 *   seasonNumber?: number | null,
 *   episodeNumber?: number | null,
 *   jimakuApiKey?: string,
 *   subdlApiKey?: string,
 *   fetchImpl?: typeof fetch
 * }} opts
 */
export async function searchOnlineSubtitles ({
  anilistId = null,
  title = '',
  episode = null,
  preferredLang = 'eng',
  imdbId = '',
  tmdbId = null,
  isMovie = false,
  seasonNumber = null,
  episodeNumber = null,
  jimakuApiKey = '',
  subdlApiKey = '',
  fetchImpl = globalThis.fetch
} = {}) {
  if (typeof fetchImpl !== 'function') return { ok: false, results: [], error: 'Fetch unavailable' }
  const errors = []
  const prefSpec = normalizeSubtitleLang(preferredLang)
  const cleanJimakuKey = String(jimakuApiKey || '').trim()
  const cleanSubdlKey = String(subdlApiKey || '').trim()
  const cleanTitle = String(title || '').trim()
  const cleanImdb = /^tt\d{5,10}$/i.test(String(imdbId || '').trim()) ? String(imdbId).trim().toLowerCase() : ''
  const cleanTmdb = Number.isSafeInteger(Number(tmdbId)) && Number(tmdbId) > 0 ? Number(tmdbId) : null
  const aid = Number(anilistId)
  const isCount = (value) => value != null && Number.isSafeInteger(Number(value)) && Number(value) >= 0
  const epNum = episode != null && Number.isFinite(Number(episode)) && Number(episode) >= 0 ? Math.trunc(Number(episode)) : null
  const mappedSeason = isCount(seasonNumber) ? Number(seasonNumber) : 1
  const mappedEp = isCount(episodeNumber) ? Number(episodeNumber) : epNum

  const tasks = []

  // 1. OpenSubtitles v3 (keyless multi-language anime subtitles via IMDb ID + season/episode)
  if (cleanImdb && (isMovie || mappedEp != null)) {
    tasks.push((async () => {
      try {
        const endpoint = isMovie
          ? `${OPENSUBTITLES_V3_BASE}/subtitles/movie/${cleanImdb}.json`
          : `${OPENSUBTITLES_V3_BASE}/subtitles/series/${cleanImdb}:${mappedSeason}:${mappedEp}.json`
        const res = await fetchImpl(endpoint, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
        if (res.ok) {
          const data = await res.json()
          return parseOpenSubtitlesV3(data, { preferredLang, episode: mappedEp })
        }
        errors.push(`OpenSubtitles HTTP ${res.status}`)
      } catch (err) {
        errors.push(`OpenSubtitles: ${err?.message || err}`)
      }
      return []
    })())
  }

  // 2. SubDL API v1 (optional free API key; release-aware multi-language anime coverage)
  if (cleanSubdlKey && (cleanImdb || cleanTmdb || cleanTitle)) {
    tasks.push((async () => {
      try {
        const params = new URLSearchParams()
        params.set('api_key', cleanSubdlKey)
        if (cleanImdb) params.set('imdb_id', cleanImdb)
        else if (cleanTmdb) params.set('tmdb_id', String(cleanTmdb))
        else params.set('film_name', cleanTitle)
        params.set('type', isMovie ? 'movie' : 'tv')
        if (!isMovie && mappedSeason != null) params.set('season_number', String(mappedSeason))
        if (!isMovie && mappedEp != null) params.set('episode_number', String(mappedEp))
        const subdlLangs = new Set()
        if (prefSpec?.subdl?.length) prefSpec.subdl.forEach((l) => subdlLangs.add(l))
        subdlLangs.add('EN')
        params.set('languages', [...subdlLangs].join(','))
        const res = await fetchImpl(`${SUBDL_API_BASE}?${params.toString()}`, {
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
        })
        if (res.ok) {
          const data = await res.json()
          return parseSubdlResults(data, { preferredLang, episode: mappedEp, season: isMovie ? null : mappedSeason })
        }
        errors.push(`SubDL HTTP ${res.status}`)
      } catch (err) {
        errors.push(`SubDL: ${err?.message || err}`)
      }
      return []
    })())
  }

  // 3. Jimaku (Japanese subtitles by AniList ID when API key is provided)
  if (cleanJimakuKey && Number.isSafeInteger(aid) && aid > 0) {
    tasks.push((async () => {
      try {
        const searchRes = await fetchImpl(`https://jimaku.cc/api/entries/search?anilist_id=${aid}`, {
          headers: { Authorization: cleanJimakuKey },
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
        })
        if (searchRes.ok) {
          const entries = await searchRes.json()
          const entryId = Array.isArray(entries) ? entries[0]?.id : null
          if (entryId) {
            const epParam = epNum != null ? `?episode=${epNum}` : ''
            const filesRes = await fetchImpl(`https://jimaku.cc/api/entries/${entryId}/files${epParam}`, {
              headers: { Authorization: cleanJimakuKey },
              signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
            })
            if (filesRes.ok) {
              const files = await filesRes.json()
              return normalizeJimakuFiles(files, epNum)
            }
            errors.push(`Jimaku HTTP ${filesRes.status}`)
          }
        } else {
          errors.push(`Jimaku HTTP ${searchRes.status}`)
        }
      } catch (err) {
        errors.push(`Jimaku: ${err?.message || err}`)
      }
      return []
    })())
  }

  // 4. AnimeTosho JSON feed (keyless anime fansub attachments)
  if (cleanTitle) {
    tasks.push((async () => {
      const epStr = epNum != null ? ` ${String(epNum).padStart(2, '0')}` : ''
      const q = encodeURIComponent(`${cleanTitle}${epStr}`.trim())
      try {
        const res = await fetchImpl(`https://feed.animetosho.net/json?q=${q}`, {
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
        })
        if (res.ok) {
          const data = await res.json()
          return parseAnimeToshoAttachments(data, epNum)
        }
        errors.push(`AnimeTosho HTTP ${res.status}`)
      } catch (err) {
        errors.push(`AnimeTosho: ${err?.message || err}`)
      }
      return []
    })())
  }

  const settled = await Promise.all(tasks)
  const rawResults = settled.flat()

  // Prioritize the viewer's preferred subtitle language at the top while keeping other languages available below.
  const prefCanon = prefSpec?.canonical || ''
  const preferredTier = []
  const otherTier = []
  const seenUrls = new Set()
  for (const r of rawResults) {
    if (!r?.url || seenUrls.has(r.url)) continue
    seenUrls.add(r.url)
    if (prefCanon && r.lang === prefCanon) preferredTier.push(r)
    else otherTier.push(r)
  }
  const results = [...preferredTier, ...otherTier]

  return {
    ok: results.length > 0 || errors.length === 0,
    results,
    hasJimakuKey: Boolean(cleanJimakuKey),
    hasSubdlKey: Boolean(cleanSubdlKey),
    errors
  }
}

/** A request that got no answer, as the browser, the app's own request or the system says it: told apart from a file that cannot be read. */
export const TIMED_OUT_RX = /time(?:d )?-?out|abort/i
export const UNREACHED_RX = /failed to fetch|network|offline|enotfound|econn|dns|ERR_/i
const NO_ANSWER_RX = new RegExp(`${TIMED_OUT_RX.source}|${UNREACHED_RX.source}`, 'i')

/**
 * Download an online subtitle file (plain `.ass`/`.srt`/`.vtt`, `.gz`, or `.zip` archive) safely (max 15 MB).
 * @param {string} url
 * @param {{ episode?: number | null, otherEpisode?: number | null, season?: number | null, isFilm?: boolean, fetchImpl?: typeof fetch }} [opts]
 */
export async function downloadOnlineSubtitle (url, { episode = null, otherEpisode = null, season = null, isFilm = false, fetchImpl = globalThis.fetch } = {}) {
  const clean = String(url || '').trim()
  if (!/^https?:\/\//i.test(clean)) return { ok: false, error: 'Invalid subtitle URL' }
  if (typeof fetchImpl !== 'function') return { ok: false, error: 'Fetch unavailable' }
  try {
    const res = await fetchImpl(clean, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
    const contentLength = Number(res.headers?.get?.('content-length'))
    if (Number.isFinite(contentLength) && contentLength > MAX_SUBTITLE_BYTES) {
      res.body?.cancel?.().catch(() => {})
      return { ok: false, error: 'Subtitle file exceeds 15 MB limit' }
    }
    let bytes = null
    let text = ''
    if (res.body && typeof res.body.getReader === 'function') {
      const rawRes = await readStreamBytesWithCap(res.body, MAX_SUBTITLE_BYTES)
      if (!rawRes.ok) return rawRes
      bytes = rawRes.bytes
    } else if (typeof res.arrayBuffer === 'function') {
      const ab = await res.arrayBuffer()
      if (ab.byteLength > MAX_SUBTITLE_BYTES) return { ok: false, error: 'Subtitle file exceeds 15 MB limit' }
      bytes = new Uint8Array(ab)
    } else {
      text = await res.text()
    }

    if (bytes) {
      const isZipMagic = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
      const isGzipMagic = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b
      if (isZipMagic) {
        return await extractSubtitleFromZip(bytes, { episode, otherEpisode, season, isFilm })
      }
      if (isGzipMagic) {
        let readRes = null
        if (typeof DecompressionStream === 'function') {
          try {
            const gunzipStream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
            readRes = await readStreamBytesWithCap(gunzipStream, MAX_SUBTITLE_BYTES)
          } catch {
            readRes = null
          }
        }
        if (!readRes) {
          readRes = gunzipBytes(bytes, MAX_SUBTITLE_BYTES)
        }
        if (!readRes.ok) return readRes
        text = decodeSubtitleBytes(readRes.bytes)
      } else {
        text = decodeSubtitleBytes(bytes)
      }
    }

    if (!text || text.length > MAX_SUBTITLE_BYTES || text.includes('\0')) {
      return { ok: false, error: 'Subtitle file is empty or binary' }
    }
    return { ok: true, content: text }
  } catch (err) {
    const why = `${err?.name || ''} ${err?.message || err}`.trim()
    return { ok: false, error: NO_ANSWER_RX.test(why) ? why : 'Could not open this subtitle file.' }
  }
}

export { SUB_FILE_RX }
