<script context='module'>
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import { click } from '@/modules/lib/click.js'
  import { fastPrettyBytes, since, matchPhrase, createListener } from '@/modules/util.js'
  import { getEpisodeMetadataForMedia, getKitsuMappings } from '@/modules/anime/anime.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import { COMMON } from '@/modules/bridge.js'
  import { malDubs } from '@/modules/anime/animedubs.js'
  import { settings } from '@/modules/settings.js'
  import { toast } from 'svelte-sonner'
  import { Database, BadgeCheck, HardDrive, FileQuestion, AlertCircle, TriangleAlert, Award } from 'lucide-svelte'
  import { seederTier } from '@/modules/seasonal/grab/rankCandidates.js'
  import { formatScoreBreakdown, sortEngineFromSettings } from '@/modules/seasonal/grab/sortEngine.js'
  import { isWeakReleaseGroup } from '@/modules/anime/anitomyGroup.js'
  import { stripLanguageCodeBrackets } from '@/modules/anime/releaseTitleClean.js'
  import { detectStreamingService, stripStreamingServiceTokens } from '@/modules/seasonal/grab/releaseQuality.js'
  import { isFansubGroup } from '@/modules/seasonal/grab/fansubTier.js'
  import { ladderSectionLabel, packEpisodeSize, scrapeableHash, modalPackSpan, releasePageUrl } from '@/modules/seasonal/grab/modalView.js'

  const { reactive, init } = createListener(['torrent-button', 'torrent-safe-area'])

  /**
   * The card's palette (owner 2026-11-01: "revise the entire color palette to be more coherent"). Colour carries meaning
   * only: good / recommended, caution, bad, SeaDex, fansub, and one hue per ladder section. Technical terms (source,
   * service, codec, audio, language) share one quiet tone; resolution is graded: 1080p and up good, 720p caution, below bad.
   */
  export const CHIP_COLORS = Object.freeze({ good: '#4ade80', warn: '#fbbf24', bad: '#f87171', neutral: '#94a3b8' })
  // The service last, in its own colour (owner 2026-11-02: "color the services ... put it ... at the end").
  const TERM_ORDER = ['resolution', 'source', 'video', 'audio', 'language', 'service']
  const SERVICE_COLORS = Object.freeze({
    Crunchyroll: '#f47521', // orange
    Netflix: '#e50914', // red
    Amazon: '#00a8e1', // Prime Video blue
    'Disney+': '#4f7cff', // Disney+ royal blue, lightened
    HIDIVE: '#00aeef', // cyan
    Hulu: '#1ce783', // green
    ABEMA: '#33c27a', // ABEMA green
    Bilibili: '#fb7299', // bilibili pink
    Bahamut: '#00b4d8', // Bahamut Anime Crazy cyan
    'U-NEXT': '#e0e0e0', // black-and-white brand: light grey
    ADN: '#1e90ff', // ADN blue
    Max: '#5b3dff', // Max indigo
    Funimation: '#a34ff2', // Funimation purple
    iQIYI: '#00cc36', // iQIYI green
    TVer: '#22b8e5', // TVer light blue
    WeTV: '#ff6a00', // WeTV orange
    Viki: '#2e9cff', // Viki blue
    Shahid: '#10c296', // Shahid teal
    'Apple TV+': '#d1d5db', // monochrome brand: silver
    VRV: '#ffd800', // VRV yellow
    MGTV: '#ff5f00', // Mango TV orange
    KKTV: '#e8e317', // KKTV yellow
    DMM: '#ff4d4d', // DMM red
    'Hami Video': '#00a5e3', // Hami blue
    Animax: '#e4007f', // Animax magenta
    'Ani-One': '#ff7a00', // Ani-One orange
    AnimeLab: '#ff3b30', // AnimeLab red
    Wakanim: '#e63946', // Wakanim red
    'LINE TV': '#06c755', // LINE green
    AnimeOnegai: '#ff4f8b' // AnimeOnegai pink
  })
  const SOURCE_TERMS = new Set(['Blu-ray', 'Raw', 'WEB-DL', 'WEBRip'])
  const LANGUAGE_TERMS = new Set(['Multi Sub', 'Dual Audio', 'English Audio', 'Chinese Audio', 'Uncensored'])
  /** @param {{ key?: string, term: { text: string, color?: string } }} t */
  function termKind (t) {
    if (t.key === 'SERVICE') return 'service'
    if (t.term.color === 'var(--quaternary-color)') return 'resolution'
    if (SOURCE_TERMS.has(t.term.text)) return 'source'
    if (t.term.color === 'var(--tertiary-color)') return 'video'
    if (LANGUAGE_TERMS.has(t.term.text)) return 'language'
    return 'audio'
  }
  /** @param {string} text "1080p", "720", "1920x1080" */
  export function resolutionChipColor (text) {
    const nums = String(text).match(/\d{3,4}/g) || []
    const lines = Number(/x/i.test(String(text)) ? nums[nums.length - 1] : nums[0])
    if (!Number.isFinite(lines)) return CHIP_COLORS.neutral
    return lines >= 1080 ? CHIP_COLORS.good : lines >= 720 ? CHIP_COLORS.warn : CHIP_COLORS.bad
  }
  /**
   * The technical terms in one fixed order (resolution, source, service, video, audio, language), each once, with its colour.
   * @param {Array<{ key?: string, term: { text: string, color?: string } }> | null | undefined} termObjects
   * @param {{ drop?: string }} [opts] a term another chip already says (the "Blu-ray" section drops the "Blu-ray" term)
   */
  export function orderedTerms (termObjects, opts = {}) {
    const seen = new Set()
    const out = []
    for (const t of termObjects || []) {
      const text = t?.term?.text
      if (!text || seen.has(text) || text === opts.drop) continue
      seen.add(text)
      out.push({ text, kind: termKind(t) })
    }
    out.sort((a, b) => TERM_ORDER.indexOf(a.kind) - TERM_ORDER.indexOf(b.kind))
    return out.map(({ text, kind }) => ({ text, chip: kind === 'resolution' ? resolutionChipColor(text) : kind === 'service' ? (SERVICE_COLORS[text] || CHIP_COLORS.neutral) : CHIP_COLORS.neutral }))
  }
  init(true)

  /** @typedef {import('../../../../extensions').TorrentResult} Result */
  /** @typedef {import('anitomyscript').AnitomyResult} AnitomyResult */

  const termMapping = {}
  termMapping['5.1'] = { text: '5.1', color: 'var(--octonary-color)' }
  termMapping['5.1CH'] = termMapping[5.1]
  termMapping.TRUEHD = { text: 'TrueHD', color: 'var(--octonary-color)' }
  termMapping['TRUEHD5.1'] = { text: 'TrueHD 5.1', color: 'var(--octonary-color)' }
  termMapping['TRUEHD7.1'] = { text: 'TrueHD 7.1', color: 'var(--octonary-color)' }
  termMapping['TRUE-HD'] = termMapping.TRUEHD
  termMapping.MLP = termMapping.TRUEHD
  termMapping['MLP FBA'] = termMapping.TRUEHD
  termMapping.DTS = { text: 'DTS', color: 'var(--octonary-color)' }
  termMapping['DTS-HD'] = { text: 'DTS-HD', color: 'var(--octonary-color)' }
  termMapping.DTSHD = termMapping['DTS-HD']
  termMapping['DTS HD'] = termMapping['DTS-HD']
  termMapping['DTS-HD MA'] = { text: 'DTS-HD MA', color: 'var(--octonary-color)' }
  termMapping['DTSHDMA'] = termMapping['DTS-HD MA']
  termMapping['DTS-MA'] = termMapping['DTS-HD MA']
  termMapping.DTSMA = termMapping['DTS-HD MA']
  termMapping['DTS HD MA'] = termMapping['DTS-HD MA']
  termMapping['DTS-HD HRA'] = { text: 'DTS-HD HRA', color: 'var(--octonary-color)' }
  termMapping['DTSHD HRA'] = termMapping['DTS-HD HRA']
  termMapping['DTS HD HRA'] = termMapping['DTS-HD HRA']
  termMapping['DTS-X'] = { text: 'DTS:X', color: 'var(--octonary-color)' }
  termMapping.DTSX = termMapping['DTS-X']
  termMapping['DTS X'] = termMapping['DTS-X']
  termMapping['DTS5.1'] = { text: 'DTS 5.1', color: 'var(--octonary-color)' }
  termMapping['DTS 5.1'] = termMapping['DTS5.1']
  termMapping['DTS7.1'] = { text: 'DTS 7.1', color: 'var(--octonary-color)' }
  termMapping['DTS 7.1'] = termMapping['DTS7.1']
  termMapping['DTS-ES'] = { text: 'DTS-ES', color: 'var(--octonary-color)' }
  termMapping.DTSES = termMapping['DTS-ES']
  termMapping['AAC2.0'] = { text: 'AAC', color: 'var(--octonary-color)' }
  termMapping['AAC 2.0'] = termMapping['AAC2.0']
  termMapping.AAC = termMapping['AAC2.0']
  termMapping.AACX2 = termMapping.AAC
  termMapping.AACX3 = termMapping.AAC
  termMapping.AACX4 = termMapping.AAC
  termMapping['OPUS2.0'] = { text: 'Opus', color: 'var(--octonary-color)' }
  termMapping['OPUS 2.0'] = termMapping['OPUS2.0']
  termMapping.OPUS = termMapping['OPUS2.0']
  termMapping.EAC3 = { text: 'EAC3', color: 'var(--octonary-color)' }
  termMapping['E-AC-3'] = termMapping.EAC3
  termMapping['E-AC3'] = termMapping.EAC3
  termMapping.AC3 = { text: 'AC3', color: 'var(--octonary-color)' }
  termMapping['AC-3'] = termMapping.AC3
  termMapping['DDP2.0'] = { text: 'Dolby', color: 'var(--octonary-color)' }
  termMapping['DDP 2.0'] = termMapping['DDP2.0']
  termMapping.DDP = termMapping['DDP2.0']
  termMapping.FLAC = { text: 'FLAC', color: 'var(--octonary-color)' }
  termMapping.FLACX2 = termMapping.FLAC
  termMapping.FLACX3 = termMapping.FLAC
  termMapping.FLACX4 = termMapping.FLAC
  termMapping.BLURAY = { text: 'Blu-ray', color: 'var(--octonary-color)' }
  termMapping.VORBIS = { text: 'Vorbis', color: 'var(--octonary-color)' }
  termMapping['BDRIP'] = termMapping.BLURAY
  termMapping['BDREMUX'] = termMapping.BLURAY
  termMapping.BD = termMapping.BLURAY
  termMapping['10BIT'] = { text: '10 Bit', color: 'var(--tertiary-color)' }
  termMapping['10BITS'] = termMapping['10BIT']
  termMapping['10-BIT'] = termMapping['10BIT']
  termMapping['10-BITS'] = termMapping['10BIT']
  termMapping.HI10 = termMapping['10BIT']
  termMapping.HI10P = termMapping['10BIT']
  termMapping.HI444 = { text: 'HI444', color: 'var(--tertiary-color)' }
  termMapping.HI444P = termMapping.HI444
  termMapping.HI444PP = termMapping.HI444
  termMapping.AVC = { text: 'AVC', color: 'var(--tertiary-color)' }
  termMapping.H264 = termMapping.AVC
  termMapping['H.264'] = termMapping.AVC
  termMapping.X264 = termMapping.AVC
  termMapping.HEVC = { text: 'HEVC', color: 'var(--tertiary-color)' }
  termMapping.H265 = termMapping.HEVC
  termMapping['H.265'] = termMapping.HEVC
  termMapping.X265 = termMapping.HEVC
  termMapping.AV1 = { text: 'AV1', color: 'var(--tertiary-color)' }
  termMapping.MULTISUB = { text: 'Multi Sub', color: 'var(--octonary-color)' }
  termMapping['MULTISUBS'] = termMapping.MULTISUB
  termMapping['MULTI SUBS'] = termMapping.MULTISUB
  termMapping['MULTI-SUBS'] = termMapping.MULTISUB
  termMapping['MULTISUB'] = termMapping.MULTISUB
  termMapping['MULTI SUB'] = termMapping.MULTISUB
  termMapping['MULTI-SUB'] = termMapping.MULTISUB
  termMapping['MULTIPLE SUBTITLES'] = termMapping.MULTISUB
  termMapping['MULTIPLE SUBTITLE'] = termMapping.MULTISUB
  termMapping['SUBTITLES'] = termMapping.MULTISUB
  termMapping.DUALAUDIO = { text: 'Dual Audio', color: 'var(--octonary-color)' }
  termMapping.CHINESEAUDIO = { text: 'Chinese Audio', color: 'var(--octonary-color)' }
  termMapping.ENGLISHAUDIO = { text: 'English Audio', color: 'var(--octonary-color)' }
  termMapping['DUAL AUDIO'] = termMapping.DUALAUDIO
  termMapping['DUAL-AUDIO'] = termMapping.DUALAUDIO
  termMapping['MULTI AUDIO'] = termMapping.DUALAUDIO
  termMapping['MULTI-AUDIO'] = termMapping.DUALAUDIO
  termMapping['MULTI DUB'] = termMapping.DUALAUDIO
  termMapping['MULTI-DUB'] = termMapping.DUALAUDIO
  termMapping['CN AUDIO'] = termMapping.CHINESEAUDIO
  termMapping['CHINESE AUDIO'] = termMapping.CHINESEAUDIO
  termMapping['CHINESE DUB'] = termMapping.CHINESEAUDIO
  termMapping['CHI DUB'] = termMapping.CHINESEAUDIO
  termMapping['CN DUB'] = termMapping.CHINESEAUDIO
  termMapping['ENGLISH AUDIO'] = termMapping.ENGLISHAUDIO
  termMapping['ENGLISH DUBBED'] = termMapping.ENGLISHAUDIO
  termMapping['ENGLISH DUB'] = termMapping.ENGLISHAUDIO
  termMapping['ENG DUBBED'] = termMapping.ENGLISHAUDIO
  termMapping['ENG DUB'] = termMapping.ENGLISHAUDIO
  termMapping['EN DUB'] = termMapping.ENGLISHAUDIO
  termMapping['DUAL'] = termMapping.DUALAUDIO
  termMapping['DUBBED'] = termMapping.ENGLISHAUDIO
  termMapping['DUB'] = termMapping.ENGLISHAUDIO
  termMapping[' RAW '] = { text: 'Raw', color: 'var(--octonary-color)' }
  termMapping['RAW '] = termMapping[' RAW ']
  termMapping[' RAW'] = termMapping[' RAW ']
  termMapping['(RAW)'] = termMapping[' RAW ']
  termMapping['[RAW]'] = termMapping[' RAW ']
  termMapping.UNCENSORED = { text: 'Uncensored', color: 'var(--octonary-color)' }
  termMapping.UNCENSOR = termMapping.UNCENSORED
  // The web source a release states (owner C10: "colour-coded tags (HEVC, WEBRip...)"):
  // WEB-DL is the service's own file, WEBRip a capture of its stream.
  termMapping['WEB-DL'] = { text: 'WEB-DL', color: 'var(--septenary-color)' }
  termMapping.WEBDL = termMapping['WEB-DL']
  termMapping['WEB DL'] = termMapping['WEB-DL']
  termMapping.WEBRIP = { text: 'WEBRip', color: 'var(--septenary-color)' }
  termMapping['WEB-RIP'] = termMapping.WEBRIP
  termMapping['WEB RIP'] = termMapping.WEBRIP

  /**
   * @param {Object} search
   * @param {AnitomyResult} param0
   */
  // Longest key first, so "DTS-HD MA" is found before "DTS" takes its first three letters (a "DTS" chip and "HD MA" left in the name).
  let termKeys = null
  const termKeysLongestFirst = () => (termKeys ??= Object.keys(termMapping).sort((a, b) => b.length - a.length))

  export async function sanitiseTerms (search, { video_term: vid, audio_term: aud, video_resolution: resolution, file_name: _fileName, release_group: group }) {
    const isEnglishDubbed = await malDubs.isDubMedia(search?.media)
    const video = !Array.isArray(vid) ? [vid] : vid
    const audio = !Array.isArray(aud) ? [aud] : aud

    // Preprocess fileName: remove titles from search.media.titles if they exist to prevent incorrect termMappings e.g; Synduality Noir being detected as Dual Audio (SynDUALity).
    let fileName = _fileName
    if (fileName && search?.media?.title) {
      for (const title of Object.values(search.media.title)) {
        if (title) {
          const words = title.split(/\s+/).filter(Boolean)
          for (let n = 3; n >= 1; n--) {
            if (words.length >= n) {
              const piece = words.slice(0, n).join(' ')
              if (piece.length >= 4) fileName = fileName.replace(new RegExp(piece.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '')
            }
          }
        }
      }
    }

    // Remove release group from fileName
    if (group) fileName = fileName.replace(new RegExp(String(group).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '')

    let terms = [...new Set([...video, ...audio].map(term => {
      const key = term?.toUpperCase()
      const mappedTerm = termMapping[key]
      if (mappedTerm && fileName) fileName = fileName.replace(new RegExp(key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '')
      return mappedTerm ? { key, term: mappedTerm } : null
    }).filter(t => t))]

    if (resolution) {
      for (const res of Array.isArray(resolution) ? [...new Set(resolution)].flatMap(r => String(r).split(/[\/,|]+/).map(s => s.trim()).filter(Boolean)) : String(resolution).split(/[\/,|]+/).map(s => s.trim()).filter(Boolean)) {
        terms.unshift({ key: res, term: { text: res, color: 'var(--quaternary-color)' } })
      }
    }

    for (const key of termKeysLongestFirst()) {
      if (!fileName?.trim().replace(/[[\](){}]/g, '').trim()) break
      if (fileName && (isEnglishDubbed || termMapping[key] !== termMapping.ENGLISHAUDIO) && !terms.some(existingTerm => existingTerm.key === key)) {
        if (!fileName.toLowerCase().includes(key.toLowerCase())) {
          if (matchPhrase(key.toLowerCase(), fileName, 1)) {
            terms.push({ key, term: termMapping[key] })
            fileName = fileName.replace(new RegExp(key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '')
          }
        } else {
          terms.push({ key, term: termMapping[key] })
          fileName = fileName.replace(new RegExp(key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '')
        }
      }
    }

    // If the series has an English Dub and Other audio is detected like Chinese, we can't rely on "DUB" term alone as it could be an ONA with a Japanese Dub or a Chinese Dub.
    for (const dubKey of [...(terms.some(t => t.term === termMapping.CHINESEAUDIO) ? ['DUB'] : []), ...(terms.some(t => t.term === termMapping.DUALAUDIO) && /dual\s*track/i.test(fileName) ? ['DUAL'] : [])]) { // Remove these keys
      if (terms.some(t => t.key === dubKey && t.term === termMapping[dubKey])) {
        terms = terms.filter(t => !(t.key === dubKey && t.term === termMapping[dubKey]))
      }
    }

    // Missing codec tags (common for SubsPlease): assume AVC + AAC to match ranking defaults.
    const videoCodecs = new Set([termMapping.AVC, termMapping.HEVC, termMapping.AV1])
    const audioCodecs = new Set([
      termMapping.AAC, termMapping.OPUS, termMapping.FLAC, termMapping.EAC3, termMapping.AC3,
      termMapping.DDP, termMapping.DTS, termMapping['DTS-HD'], termMapping['DTS-HD MA'],
      termMapping['DTS-X'], termMapping.TRUEHD, termMapping.VORBIS
    ])
    if (!terms.some(t => videoCodecs.has(t.term))) {
      terms.push({ key: 'AVC', term: termMapping.AVC })
    }
    if (!terms.some(t => audioCodecs.has(t.term))) {
      terms.push({ key: 'AAC', term: termMapping.AAC })
    }

    // The streaming service a web release states (CR, NF, AMZN, HIDIVE ...): read from the
    // untouched name, since the short codes are only a service beside a WEB tag.
    const service = detectStreamingService(_fileName)
    if (service) terms.push({ key: 'SERVICE', term: { text: service, color: 'var(--quaternary-color)' } })

    return [...terms]
  }

  /**
   * @param {Object} search
   * @param {AnitomyResult} result
   */
  export async function simplifyFilename (search, result) {
    const { video_term: vid, audio_term: aud, video_resolution: resolution, file_name: name, release_group: group, file_checksum: checksum } = result
    const video = !Array.isArray(vid) ? [vid] : vid
    const audio = !Array.isArray(aud) ? [aud] : aud
    const resolutions = resolution ? (Array.isArray(resolution) ? resolution : [resolution]) : []
    const removeTerm = term => {
      if (term) simpleName = simpleName.replace(new RegExp(`(TITLE_PLACEHOLDER_\\d+)|${String(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'gi'), (match, placeholder) => placeholder ?? '')
    }

    // Preprocess simpleName: remove titles from search.media.titles if they exist to prevent incorrect termMappings e.g; Synduality Noir being detected as Dual Audio (SynDUALity).
    // Drop Erai-style [ENG][POR-BR][SPA-LA]… runs (Multi Sub badge still comes from sanitiseTerms on the raw parse).
    let simpleName = stripLanguageCodeBrackets(name)
    const titleHolders = []
    if (simpleName && search?.media?.title) {
      for (const title of Object.values(search.media.title)) {
        if (title) {
          const words = title.split(/\s+/).filter(Boolean)
          for (let n = 3; n >= 1; n--) {
            if (words.length >= n) {
              const piece = words.slice(0, n).join(' ')
              if (piece.length >= 4) {
                const placeholder = `TITLE_PLACEHOLDER_${titleHolders.length}`
                titleHolders.push({placeholder, original: piece})
                simpleName = simpleName.replace(new RegExp(piece.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), placeholder)
              }
            }
          }
        }
      }
    }

    [group, checksum, ...resolutions, ...video, ...audio].forEach(removeTerm)
    const sanitized = (await sanitiseTerms(search, result))
    // Longest first, so "DTS-HD MA" goes whole instead of leaving "HD MA" behind once "DTS" is cut.
    ;[...sanitized].sort((a, b) => String(b.key).length - String(a.key).length).forEach(term => removeTerm(term.key))
    // The streaming service has its own chip (sanitiseTerms), so its code leaves the name too: "[CR]" beside Crunchyroll.
    if (detectStreamingService(name)) simpleName = stripStreamingServiceTokens(simpleName)

    // Clean file name...
    simpleName = simpleName

      // No checksums, whether or not the parse named one (owner 2026-11-01): a CRC32 in brackets, e.g. [D0EE360D] or (D0EE360D).
      .replace(/[[(][0-9a-f]{8}[\])]/gi, '')

      // Nor what a label or icon already says: a WxH resolution (the resolution chip), "Batch" (the batch icon).
      .replace(/\b\d{3,4}\s*[x×]\s*\d{3,4}\b/gi, '')
      .replace(/[[(]\s*batch\s*[\])]/gi, '')

      // Nor the file extension: what the release is, is on its labels.
      .replace(/\.(?:mkv|mp4|avi|m4v|webm|nzb|torrent)\s*$/i, '')

      // Normalize apostrophes and single quotes to standard '
      // Covers: ` ' ' ‛ ′ ‵ ʻ ʼ ʽ
      .replace(/[`''‛′‵ʻʼʽ]/g, "'")

      // Normalize double quotes to standard "
      // Covers: " " „ ‟ ″ ‶ «»
      .replace(/[""„‟″‶«»]/g, '"')

      // Normalize dashes to standard hyphen -
      // Covers: – — ‒ ‐ ‑ ⁃
      .replace(/[–—‒‐‑⁃]/g, '-')

      // Normalize weird commas and full-width punctuation
      // Covers: ， 、﹐﹑
      .replace(/[，、﹐﹑]/g, ',')

      // Normalize exclamation marks to standard !
      // Covers: ！﹗
      .replace(/[！﹗]/g, '!')

      // Remove commas (and any trailing spaces/commas) before closing brackets
      // Handles cases like 'word, , )' or 'word,)' -> 'word)'
      .replace(/,[\s,]*(?=[\])])/g, '')

      // Remove commas (and surrounding spaces) immediately after an opening bracket
      // Handles cases like '(, word' or '[ , word' -> '(word' / '[word'
      .replace(/([\[(])\s*,\s*/g, '$1')

      // Ensure exactly one space after every comma, including 'word,word' -> 'word, word'
      .replace(/,(?!\s)/g, ', ')

      // Collapse runs of multiple commas into one, e.g. ',,' -> ','
      .replace(/,[\s,]*/g, ',')

      // Collapse repeated separators (dashes, underscores, dots) into a single space
      .replace(/[-_.]{2,}/g, ' ')

      // Normalize ellipsis and multiple dots
      // Covers: … ‥
      .replace(/[…‥]/g, '...')

      // Remove any space(s) immediately after an opening bracket
      // e.g. '( word' -> '(word'
      .replace(/([\[(])\s+/g, '$1')

      // Remove any space(s) immediately before a closing bracket
      // e.g. 'word )' -> 'word)'
      .replace(/\s+([\])])/g, '$1')

      // Strip leading or trailing commas and whitespace from the whole string
      .replace(/^[,\s]+|[,\s]+$/g, '')

      // Remove leading dashes inside brackets e.g. '[-DL]' -> '[DL]'
      .replace(/([\[({])\s*-\s*/g, '$1')

      // Remove trailing dashes inside brackets e.g. '[DL-]' -> '[DL]'
      .replace(/\s*-\s*([\])}])/g, '$1')

      // Remove empty brackets or brackets containing only a dash, underscore, slash or comma
      // e.g. '[]', '()', '[-]', '( - )', '[_]', '[/]', '[\]', '[,]'
      .replace(/[\[{(]\s*[-_/\\,]?\s*[\]})]/g, '')

      // Remove unmatched closing brackets by counting openers before each closer
      // If there is no corresponding opener, the closing bracket is dropped
      .replace(/[\])}]/g, (match, offset, str) => {
        const open = match === ']' ? '[' : match === ')' ? '(' : '{'
        const before = str.slice(0, offset)
        return (before.match(new RegExp('\\' + open, 'g')) || []).length > (before.match(new RegExp('\\' + match, 'g')) || []).length ? match : ''
      })
      .trim()

    // Reintroduce placeholders e.g. series title.
    titleHolders.forEach(title => simpleName = simpleName.replace(new RegExp(title.placeholder, 'g'), title.original))

    // Clean name after restoring placeholders
    simpleName = simpleName

      // Fix titles with 'word,word' -> 'word, word'
      .replace(/,(\S)/g, ', $1')

      // Remove leading or trailing dashes
      .replace(/^[\s-]+|[\s-]+$/g, '')

      // Remove dashes preceded by a space e.g. 'WEB-DL -VARYG' -> 'WEB-DL VARYG'
      .replace(/ -(\S)/g, ' $1')

      // Collapse multiple spaces into one
      .replace(/  +/g, ' ')

      // Fix space-comma-space e.g. ' , ' -> ', '
      .replace(/ , /g, ', ')
      .trim()

    return simpleName
  }
</script>

<script>
  import { tick } from 'svelte'
  import { effectivePreferredGroup, groupsMatch, groupAffinityVersion } from '@/modules/seasonal/grab/groupAffinity.js'
  /** @type {Result & { parseObject: AnitomyResult }} */
  export let result

  /** @type {import('@/modules/providers/anilist/al.d.ts').Media} */
  export let media

  export let episode

  /** @type {Function} */
  export let play = () => {}
  /** @type {Function} Queue for download (default card action): `queue(result)` takes `defaultRoute`, `queue(result, route)` that route */
  export let queue = null
  /** The route a click downloads by (`modalDeliveryRoute`): 'torrent' or 'nzb'. */
  export let defaultRoute = 'torrent'
  /** @type {((r: any) => void) | null} Show this release's third-party mirror links. */
  export let openMirrors = null
  /** @type {((r: any) => Promise<void>) | null} Ask AnimeTosho about this one release. */

  /** @type {((r: any) => Promise<void>) | null} Scrape this one release's seeders (badge click). */
  export let scrapeRow = null

  /** Per-card, so one row's seeder check does not disable every other row's badge. */
  let checkingSeeders = false
  $: canScrape = typeof scrapeRow === 'function' && !!scrapeableHash(result)
  async function onSeederBadge () {
    if (!canScrape || checkingSeeders) return
    checkingSeeders = true
    try { await scrapeRow(result) } finally { checkingSeeders = false }
  }

  // The ladder section that placed this row (owner C10: "badges per section with colours").
  $: sectionLabel = type === 'error' ? '' : ladderSectionLabel(result?.ladderSection)
  // Shown unless another chip already says it: the SeaDex chip, or LAST USED / PINNED beside the group name.
  $: showSection = !!sectionLabel && result?.ladderSection !== 'seadex' && !(result?.ladderSection === 'recent' && preferredHit)
  // A group on the fansub list gets a "Fansub" chip (owner C10). Every other row says nothing: owner 2026-11-01 "do not display
  // not a fansub, display only fansub labels when present".
  $: groupName = isWeakReleaseGroup(result?.parseObject?.release_group, result?.title || result?.parseObject?.file_name) ? '' : result?.parseObject?.release_group
  $: isFansub = type !== 'error' && !!groupName && isFansubGroup(groupName)
  // The release's own page (nyaa, Anime Tosho): what LINKS opens even when no mirror was found (owner C12).
  $: pageUrl = type === 'error' ? '' : releasePageUrl(result)
  // A pack downloads only the wanted episode's files, so its size per episode is what it costs.
  $: packSize = type === 'error' ? null : packEpisodeSize(result, { episode, format: media?.format, mediaEpisodes: media?.episodes })

  export let type = 'default'
  /** Usenet can download (enabled and a download client set): only then is DIRECT offered. */
  export let usenetReady = false
  /** `{ badge, why }` for a "Possibly inaccurate" row; null elsewhere. @type {{ badge: string, why?: string } | null} */
  export let reason = null
  export let countdown = -1

  // Recomputed when the media, the parsed group, or the stored preference changes; cheap
  // string compare. A group pinned in Fix the search and one merely taken last time both
  // rank first but are not the same claim, so the badge says which it is — otherwise
  // "LAST USED" would appear on a show the user has never downloaded.
  $: groupPref = ($groupAffinityVersion, effectivePreferredGroup(
    media?.id,
    $settings.seasonal?.perShow?.[media?.id]?.preferredGroup
  ))
  $: preferredHit = type !== 'error' && !!groupPref &&
    groupsMatch(result?.parseObject?.release_group, groupPref.group)

  const hasSpoiler = $settings.spoilerStatus.includes(media?.mediaListEntry?.status ?? 'NOTONLIST')
  const isSpoiler = hasSpoiler && (media?.mediaListEntry?.progress ?? 0) < episode

  $: errorType = type === 'error' ? (result.title?.match(/no results|no matching|none were usable|extension is not enabled/i) ? 'warning' : 'error') : ''
  $: seeds = result?.seeders == null ? null : (Number(result.seeders) || 0)
  $: seedInfo = seederTier(seeds)
  // An NZB has no swarm, so no seeder badge at all (owner 2026-11-01: "NZB wont have seeders so we do not need to display that").
  $: showSeeders = type !== 'error' && result.kind !== 'nzb' && !result.usenetUnconfigured && (!result.source?.managed || !result.source?.name?.match(/completed/i))

  let scorePeek = false
  let cardHovered = false
  $: scoreTable = scorePeek
    ? formatScoreBreakdown({ ...result, episodesCovered: modalPackSpan(result, media) }, {
      sortEngine: sortEngineFromSettings(settings.value?.seasonal),
      // The same flags and pack span the list sorts with, so the peek's Sum is the list's.
      settings: { ...(settings.value?.seasonal || {}), dualAudioBonus: true, healthOverSize: true }
    })
    : { rows: [], total: 0 }

  function formatPoints (n) {
    const v = Number(n) || 0
    return `${v > 0 ? '+' : ''}${v}`
  }

  function syncScorePeek (e) {
    const mods = !!(e?.ctrlKey && e?.altKey)
    scorePeek = cardHovered && mods && type !== 'error'
  }
  function onCardPointerEnter (e) {
    cardHovered = true
    syncScorePeek(e)
  }
  function onCardPointerMove (e) {
    cardHovered = true
    syncScorePeek(e)
  }
  function onCardPointerLeave () {
    cardHovered = false
    scorePeek = false
  }
  function onWindowKey (e) {
    if (menuOpen && e.key === 'Escape') {
      menuOpen = false
      return
    }
    if (!cardHovered) return
    syncScorePeek(e)
  }

  // Right-click menu. Portaled to <body>: the card scales on hover, and a transformed ancestor breaks position: fixed.
  let menuOpen = false
  let menuX = 0
  let menuY = 0
  /** @type {HTMLElement | null} */
  let menuEl = null
  $: clickAction = $settings.torrentClickAction || 'download'
  $: hasTorrent = result?.kind !== 'nzb' && !!result?.link
  $: hasNzb = result?.kind === 'nzb' || !!result?.nzbUrl
  $: trustTip = result?.kind === 'nzb' ? 'Trusted' : result?.trustedBy === 'listing' ? 'Trusted: Level 2 (Anime Tosho)' : 'Trusted: Level 1 (Nyaa)'
  /** @param {MouseEvent} e */
  async function openMenu (e) {
    if (type === 'error') return
    menuX = e.clientX
    menuY = e.clientY
    menuOpen = true
    await tick()
    if (!menuEl) return
    const pad = 8
    menuX = Math.min(Math.max(pad, menuX), window.innerWidth - menuEl.offsetWidth - pad)
    menuY = Math.min(Math.max(pad, menuY), window.innerHeight - menuEl.offsetHeight - pad)
  }
  /** @param {() => void} action */
  function fromMenu (action) {
    menuOpen = false
    action()
  }
  /** @param {HTMLElement} node */
  function toBody (node) {
    document.body.appendChild(node)
    return { destroy () { node.remove() } }
  }

  function onCardActivate () {
    if (type === 'error') return
    // The click action setting (owner 2026-11-01). Watch online is not built yet: it says so and does nothing.
    const action = settings.value?.torrentClickAction
    if (action === 'online') return watchOnline()
    if (action === 'play' && hasTorrent) return play(result)
    if (typeof queue === 'function') queue(result)
    else play(result)
  }
  /** A raw row's date, as a Nyaa listing writes it: 2026-11-02 14:02 (local time). */
  function rawDate (value) {
    const d = new Date(value)
    if (!value || !Number.isFinite(d.getTime())) return ''
    const pad = (n) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  }
  /** @param {unknown} n */
  const rawCount = (n) => (n == null || n === '' || !Number.isFinite(Number(n)) ? '–' : String(n))

  /** The release's page on its listing site (nyaa, Anime Tosho, ...), in the system browser (owner 2026-11-03: "just open the listing page"). */
  function openListing () {
    if (!pageUrl) return
    COMMON.openURI(pageUrl)
    toast('Opened in your browser', { duration: 3_000 })
  }

  function watchOnline () {
    toast.message('Watch online is coming soon', { description: 'Right-click a release to download or play it.' })
  }

  let card
  $: updateGlowColor(countdown)
  function updateGlowColor(value) {
    if (!card) return
    if (countdown < 0 || countdown > 4) {
      card.style.borderColor = ''
      card.style.removeProperty('color')
      return
    }
    let color = 'var(--warning-color)'
    if (value < 3) color = 'var(--danger-color-dim)'
    card.style.borderColor = color
    card.style.setProperty('color', color)
  }
</script>

<svelte:window on:keydown={onWindowKey} on:keyup={onWindowKey} />
{#if menuOpen}
  <div class='route-menu-layer' use:toBody>
    <button type='button' class='route-menu-backdrop' aria-label='Close menu' on:click={() => { menuOpen = false }} on:contextmenu|preventDefault={() => { menuOpen = false }} />
    <div bind:this={menuEl} class='route-menu' style='left: {menuX}px; top: {menuY}px;' role='menu'>
      {#if hasTorrent}
        <!-- Plays in Shiru's player right away, downloading as it plays. -->
        <button type='button' class='route-menu-item' role='menuitem' on:click={() => fromMenu(() => play(result))}>
          <span class='flex-grow-1'>Play now</span>
          {#if clickAction === 'play'}<span class='route-default'>default</span>{/if}
        </button>
      {/if}
      <button type='button' class='route-menu-item' role='menuitem' disabled>
        <span class='flex-grow-1'>Watch online</span>
        <span class='route-default'>{clickAction === 'online' ? 'default · ' : ''}coming soon</span>
      </button>
      <div class='route-menu-sep' />
      {#if hasTorrent}
        <button type='button' class='route-menu-item' role='menuitem' on:click={() => fromMenu(() => queue?.(result, 'torrent'))}>
          <span class='flex-grow-1'>Download as torrent</span>
          {#if clickAction === 'download' && defaultRoute === 'torrent'}<span class='route-default'>default</span>{/if}
        </button>
      {/if}
      {#if hasNzb}
        <button type='button' class='route-menu-item' role='menuitem' disabled={!usenetReady} title={usenetReady ? undefined : 'Set up Usenet in Settings → Seasonal'} on:click={() => fromMenu(() => queue?.(result, 'nzb'))}>
          <span class='flex-grow-1'>Download over Usenet (NZB)</span>
          {#if !usenetReady}<span class='route-default'>not set up</span>{:else if clickAction === 'download' && defaultRoute === 'nzb'}<span class='route-default'>default</span>{/if}
        </button>
      {/if}
      <div class='route-menu-sep' />
      {#if openMirrors && (hasTorrent || result.toshoUrl || result.mirrors?.length || pageUrl)}
        <button type='button' class='route-menu-item' role='menuitem' on:click={() => fromMenu(() => openMirrors?.(result))}>Mirrors…</button>
      {/if}
      {#if pageUrl}
        <button type='button' class='route-menu-item' role='menuitem' on:click={() => fromMenu(openListing)}>Open listing page</button>
      {/if}
      {#if hasTorrent}
        <button type='button' class='route-menu-item' role='menuitem' on:click={() => fromMenu(() => copyToClipboard(result.link, 'magnet link'))}>Copy magnet link</button>
      {/if}
    </div>
  </div>
{/if}
{#if type === 'raw'}
  <!-- One line of the "All releases" listing (TorrentResults' raw table): the release as its source lists it, no labels, so the
       name is the raw name. Click and right-click do what the card's do. -->
  <div class='raw-row' role='row' tabindex='0' class:raw-dead={result.seeders != null && Number(result.seeders) === 0} use:click={onCardActivate} on:contextmenu|preventDefault={openMenu}>
    <span class='raw-cell raw-source'>{result.source?.name || result.host || ''}</span>
    <span class='raw-cell raw-name'>{result.title || ''}</span>
    <span class='raw-cell raw-num'>{result.size ? fastPrettyBytes(result.size) : '–'}</span>
    <span class='raw-cell raw-num' title={result.date && Number.isFinite(new Date(result.date).getTime()) ? since(new Date(result.date)) : undefined}>{rawDate(result.date)}</span>
    <span class='raw-cell raw-num raw-seed'>{rawCount(result.seeders)}</span>
    <span class='raw-cell raw-num'>{rawCount(result.downloads)}</span>
  </div>
{:else}
<div
  class='card bg-dark p-15 d-flex mx-0 mb-10 mt-0 position-relative rounded-3'
  class:pointer={type !== 'error'}
  class:scale={type !== 'error'}
  class:not-reactive={!$reactive || type === 'error'}
  class:glow={countdown > -1}
  class:error-card={type === 'error'}
  role='button'
  tabindex='0'
  use:click={onCardActivate}
  on:contextmenu|preventDefault={openMenu}
  on:pointerenter={onCardPointerEnter}
  on:pointermove={onCardPointerMove}
  on:pointerleave={onCardPointerLeave}
  class:score-peeking={scorePeek}
  title={type === 'error' ? result.title : undefined}
>
  {#if scorePeek && scoreTable.rows.length}
    <div class='score-peek' role='tooltip'>
      <table class='score-peek-table'>
        <tbody>
          {#each scoreTable.rows as row}
            <tr>
              <td class='score-peek-label'>{row.label}</td>
              <td class='score-peek-points'>{formatPoints(row.points)}</td>
            </tr>
          {/each}
          <tr class='score-peek-total'>
            <td class='score-peek-label'>Sum</td>
            <td class='score-peek-points'>{formatPoints(scoreTable.total)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  {/if}
  <div class='position-absolute top-0 left-0 w-full h-full'>
    <div class='position-absolute w-full h-full overflow-hidden rounded-3 error-overlay z-5 pointer-events-none' class:d-none={type !== 'error'}/>
    <div class='position-absolute w-full h-full overflow-hidden rounded-3' class:image-border={type === 'default'} >
      <SmartImage class='img-cover w-full h-full {isSpoiler ? `blur-6` : ``}' images={[
        () => getEpisodeMetadataForMedia(media).then(metadata => metadata?.[episode]?.image),
          media.bannerImage,
          ...(media.trailer?.id ? [
          `https://i.ytimg.com/vi/${media.trailer.id}/maxresdefault.jpg`,
          `https://i.ytimg.com/vi/${media.trailer.id}/hqdefault.jpg`] : []),
        () => getKitsuMappings(media.id).then(metadata =>
          [metadata?.included?.[0]?.attributes?.coverImage?.original,
          metadata?.included?.[0]?.attributes?.coverImage?.large,
          metadata?.included?.[0]?.attributes?.coverImage?.small,
          metadata?.included?.[0]?.attributes?.coverImage?.tiny])]}
      />
    </div>
    <div class='position-absolute rounded-3 opacity-transition-hack' style='background: var(--torrent-card-gradient);' />
  </div>
  <div class='d-flex pl-10 flex-column justify-content-between w-full h-auto position-relative' style='min-height: {scorePeek ? "13.5rem" : "10rem"}; min-width: 0;'>
    <div class='d-flex w-full align-items-center'>
      {#if type === 'error'}
        <div class='d-flex align-items-center justify-content-center mr-10 z-1' class:text-warning-dim={errorType === 'warning'} class:text-danger-dim={errorType === 'error'}>
          <svelte:component this={errorType === 'warning' ? AlertCircle : TriangleAlert} size='2.5rem' />
        </div>
      {:else if result.seadex}
        <div class='d-flex align-items-center justify-content-center mr-10 z-1 seadex-mark'>
          <Award size='2.5rem' />
        </div>
      {:else if result.trusted}
        <!-- Sized to the group name, in the chip palette's green (owner 2026-11-03: the loud green check did not fit the app).
             The tooltip names the level, in the setting's words: the tracker's own flag is level 1, an Anime Tosho listing
             (`trustedBy: 'listing'`) level 2. A Usenet post has no level of its own. -->
        <div class='d-flex align-items-center justify-content-center mr-10 z-1 trust-mark' title={trustTip}>
          <BadgeCheck size='2.2rem' />
        </div>
      {/if}
      <div class='font-size-22 font-weight-bold text-nowrap d-flex align-items-center' class:text-warning-dim={errorType === 'warning'} class:text-danger-dim={errorType === 'error'}>
        {#if type === 'error'}
          {result.source?.name || '—'}
        {:else}
          {isWeakReleaseGroup(result.parseObject?.release_group, result.title || result.parseObject?.file_name) ? '—' : result.parseObject.release_group}
        {/if}
        <!-- The group taken last time for this show. The list is ranked by quality and
             seeders, so last week's group can land anywhere in it; without a marker the
             user has to read release names every episode to stay consistent. -->
        {#if preferredHit}
          {#if groupPref.source === 'override'}
            <span class='last-used-badge ml-10'>PINNED</span>
          {:else}
            <span class='last-used-badge ml-10' title={groupPref.episode != null ? `Used for episode ${groupPref.episode}` : undefined}>LAST USED</span>
          {/if}
        {/if}
        {#if countdown > -1}
          <div class='ml-10'>[{countdown}]</div>
        {/if}
      </div>
      <!-- The row's actions, apart from its labels (owner 2026-11-01: LINKS sat among the chips and the card took its click).
           `torrent-button` keeps the card from activating, as it does for the play button. -->
      {#if type !== 'error'}
        <div class='d-flex align-items-center ml-auto z-1 card-actions'>
          {#if result.batch}
            <div class='d-flex mr-10' title='Batch'><Database size='2.5rem'/></div>
          {/if}
          {#if result.source?.icon}
            <img class='wh-25 mr-10' src={(!result.source.icon.startsWith('http') ? 'data:image/png;base64,' : '') + result.source.icon} alt={result.source.name} title={result.source.name}>
          {:else if result.source?.managed}
            <div class='d-flex mr-10' title={result.source.name}><HardDrive size='2.5rem'/></div>
          {/if}
          <!-- One button for the release's other download places (owner 2026-11-01: "LINKS" / "FIND LINKS" read as two
               features). It always opens the dialog; the dialog looks the release up when nothing is known yet. -->
          {#if openMirrors && (hasTorrent || result.toshoUrl || result.mirrors?.length || pageUrl)}
            <button
              type='button'
              class='torrent-button rounded px-10 py-5 text-nowrap font-weight-bold d-flex align-items-center chip action-btn mirror-btn'
              on:click|stopPropagation={() => openMirrors(result)}
            >
              Mirrors
            </button>
          {/if}
        </div>
      {:else}
        <div class='d-flex z-1 ml-auto'>
          {#if result.source?.icon}
            <img class='wh-25' src={(!result.source.icon.startsWith('http') ? 'data:image/png;base64,' : '') + result.source.icon} alt={result.source.name} title={result.source.name}>
          {:else}
            <FileQuestion size='2.5rem' />
          {/if}
        </div>
      {/if}
    </div>
    <div
      class='py-5 font-size-14 d-flex align-items-center position-relative'
      class:text-warning-dim={errorType === 'warning'}
      class:text-danger-dim={errorType === 'error'}
      class:text-muted={type !== 'error'}
    >
      {#if type === 'error'}
        <span class='overflow-hidden text-truncate'>{result.title}</span>
      {:else}
        {#await simplifyFilename({ media, episode }, result.parseObject) then fileName}
          <span class='overflow-hidden text-truncate'>{fileName}</span>
        {/await}
      {/if}
    </div>
    {#if type !== 'error'}
      <!-- z-1: above the card's border overlay, so the seeder badge takes its click and the chips show their tooltips. -->
      <div class='metadata-container d-flex w-full align-items-start text-dark font-size-14 position-relative z-1' style='line-height: 1;'>
        <div class='primary-metadata py-5 d-flex flex-row align-items-center flex-wrap gap-5'>
          <!-- A pack shows what the wanted episode weighs (owner 2026-11-02: "just the weight of an episode from a pack"); the
               whole pack is its tooltip. `~` marks the estimate: the pack over the episodes it covers. -->
          {#if packSize?.perEpisode}
            <div class='text-light d-flex align-items-center text-nowrap' title='Whole pack: {fastPrettyBytes(result.size)}'>{packSize.estimate ? '~' : ''}{fastPrettyBytes(packSize.perEpisode)}</div>
          {:else}
            <div class='text-light d-flex align-items-center text-nowrap'>{fastPrettyBytes(result.size)}</div>
          {/if}
          {#if showSeeders}
            <div class='text-light d-flex align-items-center text-nowrap'>&nbsp;•&nbsp;</div>
            <!-- A button when the row can be scraped (owner B5: click the badge to ask the
                 trackers); a plain label otherwise. -->
            <svelte:element
              this={canScrape ? 'button' : 'div'}
              type={canScrape ? 'button' : undefined}
              role={canScrape ? undefined : 'status'}
              class='seeders-pill d-flex align-items-center text-nowrap font-weight-bold' class:torrent-button={canScrape}
              class:seed-dead={seedInfo.tier === 'dead'}
              class:seed-low={seedInfo.tier === 'low'}
              class:seed-ok={seedInfo.tier === 'ok'}
              class:seed-good={seedInfo.tier === 'good'}
              class:seed-button={canScrape}
              title={canScrape ? 'Check seeders' : (seedInfo.tier === 'low' ? seedInfo.label : undefined)}
              on:click|stopPropagation={onSeederBadge}
            >
              {#if checkingSeeders}
                Checking…
              {:else if seeds == null}
                Seeders unknown
              {:else}
                {seeds} {seeds === 1 ? 'Seeder' : 'Seeders'}
              {/if}
            </svelte:element>
          {/if}
          <div class='text-light d-flex align-items-center text-nowrap'>&nbsp;•&nbsp;</div>
          <div class='text-light d-flex align-items-center text-nowrap' title={rawDate(result.date) || undefined}>{since(new Date(result.date))}</div>
        </div>
        <div class='secondary-metadata d-flex flex-wrap ml-auto justify-content-end gap-5'>
          <!-- One fixed order, left to right (owner 2026-11-01: "places of badges predictable"): why the row is unsure, why it
               is placed here, warnings, then the release's technical terms with the streaming service last (`orderedTerms`). A label that would repeat another
               is left out: the Curated chip says what the ladder's "SeaDex" would, the "Fansub" section what the Fansub chip
               would, the "Blu-ray" section what the Blu-ray term would, and LAST USED / PINNED beside the group what "Recently selected" would.
               `judgeModalResults` never crowns a curated row and `crownBestRelease` re-asserts it, so Best Release and the
               SeaDex chip never meet on one card. -->
          {#if reason?.badge}
            <div class='rounded px-10 py-5 text-nowrap font-weight-bold d-flex align-items-center chip chip-warn' title={reason.why || undefined}>{reason.badge}</div>
          {/if}
          {#if type === 'best'}
            <div class='rounded px-10 py-5 text-nowrap font-weight-bold d-flex align-items-center chip chip-good'>Best</div>
          {/if}
          {#if showSection}
            <div class='rounded px-10 py-5 text-nowrap font-weight-bold d-flex align-items-center chip section-{result.ladderSection}'>{sectionLabel}</div>
          {/if}
          {#if result.seadex}
            <div class='rounded px-10 py-5 text-nowrap font-weight-bold d-flex align-items-center chip seadex-badge' class:seadex-badge-best={result.seadexBest} title={result.seadexBest ? 'SeaDex best' : 'SeaDex alt'}>{result.seadexBest ? 'Curated Best' : 'Curated Alt'}</div>
          {/if}
          {#if isFansub && result.ladderSection !== 'fansub'}
            <div class='rounded px-10 py-5 text-nowrap font-weight-bold d-flex align-items-center chip kind-fansub'>Fansub</div>
          {/if}
          <!-- "Remake" is Nyaa's word for its uploader-declared flag: someone's re-encode of another group's release, never a
               remake of the show. The field stays `remake`; every surface says re-encode. -->
          {#if result.remake}
            <div class='rounded px-10 py-5 text-nowrap font-weight-bold d-flex align-items-center chip chip-warn'>re-encode</div>
          {/if}
          <!-- A BDMV / ISO / BD50 dump: listed, but not a playable episode encode, and AutoGrab will not take it. -->
          {#if result.rawDisc}
            <div class='rounded px-10 py-5 text-nowrap font-weight-bold d-flex align-items-center chip chip-bad' title='A full disc image, not a playable episode'>raw disc</div>
          {/if}
          {#await sanitiseTerms({ media, episode }, result.parseObject) then termObjects}
            {#each orderedTerms(termObjects, { drop: result.ladderSection === 'disc' ? 'Blu-ray' : '' }) as term}
              <div class='rounded px-10 py-5 text-nowrap font-weight-bold d-flex align-items-center chip' style='--chip: {term.chip}'>{term.text}</div>
            {/each}
          {/await}
        </div>
      </div>
    {/if}
  </div>
  <div bind:this={card} class='position-absolute rounded-3 bd-highlight opacity-transition-hack' class:border-best={type === 'best'} class:border-magnet={type === 'magnet'} class:border-warning-dim={errorType === 'warning'} class:border-danger-dim={errorType === 'error'} />
</div>
{/if}

<style>
  /* The grid columns come from the table (`--raw-cols` on TorrentResults' .raw-table), so header and rows line up. */
  .raw-row {
    display: grid;
    grid-template-columns: var(--raw-cols);
    align-items: center;
    min-height: 2.6rem;
    cursor: pointer;
    border-top: 1px solid hsla(0, 0%, 100%, 0.05);
  }
  .raw-row:nth-child(even) {
    background: hsla(0, 0%, 100%, 0.025);
  }
  .raw-row:hover,
  .raw-row:focus-visible {
    background: hsla(210, 80%, 60%, 0.12);
    outline: none;
  }
  .raw-cell {
    padding: 0.35rem 0.8rem;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .raw-source {
    color: var(--dm-muted-color, #aaa);
  }
  .raw-name {
    color: #e8e8ea;
  }
  .raw-num {
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: var(--dm-muted-color, #bbb);
  }
  .raw-seed {
    color: hsl(140, 55%, 60%);
  }
  .raw-dead .raw-name {
    opacity: 0.6;
  }
  /* Reads as a hint, not a recommendation — the ranking still decides order. */
  /* Blue, distinct from the green LAST USED badge — they can appear together. */

  .last-used-badge {
    font-size: 1.05rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    padding: 0.15rem 0.5rem;
    border-radius: 0.35rem;
    background: color-mix(in srgb, #4ade80 22%, transparent);
    color: color-mix(in srgb, #4ade80 55%, #ffffff);
    white-space: nowrap;
  }
  .score-peeking {
    overflow: hidden;
  }
  .score-peek {
    position: absolute;
    inset: 0.45rem;
    z-index: 30;
    box-sizing: border-box;
    width: auto;
    max-width: none;
    min-width: 0;
    max-height: none;
    height: auto;
    padding: 0.45rem 0.55rem;
    border-radius: var(--tip-radius);
    background: var(--tip-bg);
    border: var(--tip-border);
    box-shadow: var(--tip-shadow);
    color: var(--dm-base-text-color);
    font-size: 1.05rem;
    line-height: 1.2;
    pointer-events: none;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    justify-content: center;
  }
  .score-peek-table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
  }
  .score-peek-label {
    padding: 0.05rem 0.55rem 0.05rem 0;
    text-align: left;
    vertical-align: baseline;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .score-peek-points {
    width: 4.25rem;
    padding: 0.05rem 0;
    text-align: right;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    vertical-align: baseline;
  }
  .score-peek-total {
    border-top: 1px solid var(--tip-divider);
    font-weight: 700;
  }
  .score-peek-total td {
    padding-top: 0.28rem;
  }
  .scale {
    transition: transform 0.2s ease;
  }
  .scale:hover {
    transform: scale(1.015);
  }
  /* The Best chip says it; the outline only lifts the card, in white not an accent colour (owner 2026-11-02). */
  .border-best {
    border: .1rem solid hsla(var(--white-color-hsl), .3);
  }
  .border-magnet {
    border: .1rem solid var(--quaternary-color);
  }
  .seadex-mark {
    color: var(--primary-color-light, #3db4f2);
  }
  .trust-mark { color: color-mix(in srgb, #4ade80 55%, #ffffff); }
  .seadex-badge { --chip: #60a5fa; }
  .chip.seadex-badge-best { background: color-mix(in srgb, var(--chip) 32%, transparent); }
  .seeders-pill {
    font-size: 1.45rem;
    letter-spacing: 0.02em;
    padding: 0.15rem 0.55rem;
    border-radius: 0.35rem;
  }
  /* The pill as a control: same look, plus an affordance. */
  .seed-button {
    border: 1px dashed currentColor;
    cursor: pointer;
    font-family: inherit;
  }
  .seed-button:hover {
    filter: brightness(1.25);
  }
  /* Every label chip: a soft fill of its colour and a light tint of it as text, no outline, the size of the LINKS button
     (owner 2026-11-01). Each chip sets only `--chip`. */
  .chip {
    font-size: 1.2rem;
    line-height: 1;
    border: 0;
    background: color-mix(in srgb, var(--chip, #ffffff) 20%, transparent);
    color: color-mix(in srgb, var(--chip, #ffffff) 55%, #ffffff);
  }
  /* One colour per ladder section, so the head of the list reads as its sections. */
  .chip-good { --chip: #4ade80; }
  .chip-warn { --chip: #fbbf24; }
  .chip-bad { --chip: #f87171; }
  .chip-neutral { --chip: #94a3b8; }
  .section-recent { --chip: #4ade80; }
  .section-seadex { --chip: #60a5fa; }
  .section-fansub { --chip: #f472b6; }
  .section-disc { --chip: #fb923c; }
  .section-ripper { --chip: #a78bfa; }
  .action-btn { --chip: #d1d5db; background: color-mix(in srgb, var(--chip) 28%, transparent); color: #ffffff; cursor: pointer; }
  .action-btn:hover:not(:disabled) { background: color-mix(in srgb, var(--chip) 40%, transparent); }
  :global(.route-menu-layer) { position: fixed; inset: 0; z-index: 100000; }
  :global(.route-menu-backdrop) { position: fixed; inset: 0; background: transparent; border: 0; padding: 0; }
  :global(.route-menu) {
    position: fixed;
    min-width: 24rem;
    padding: 0.4rem 0;
    background: var(--dm-card-bg, #1e1e24);
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 0.4rem;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
  }
  :global(.route-menu-item) {
    display: flex;
    align-items: center;
    width: 100%;
    border: 0;
    background: transparent;
    color: inherit;
    text-align: left;
    padding: 0.6rem 1.2rem;
    font-size: 1.35rem;
    cursor: pointer;
  }
  :global(.route-menu-item:hover:not(:disabled)) { background: rgba(255, 255, 255, 0.08); }
  :global(.route-menu-item:disabled) { opacity: 0.45; cursor: default; }
  :global(.route-menu-sep) { height: 1px; margin: 0.35rem 0; background: rgba(255, 255, 255, 0.1); }
  :global(.route-default) { margin-left: 1.2rem; font-size: 1.1rem; color: rgba(255, 255, 255, 0.5); }
  /* Size, seeders and age stay on one line; the chips wrap beside them instead (owner 2026-11-01: the age fell to a second line). */
  .primary-metadata {
    flex-shrink: 0;
    flex-wrap: nowrap !important;
  }
  .secondary-metadata {
    min-width: 0;
    padding-left: 1rem;
  }
  .kind-fansub { --chip: #f472b6; }
  .seeders-pill .seed-warn {
    font-size: 1.05rem;
    font-weight: 700;
    text-transform: uppercase;
    opacity: 0.95;
  }
  .seed-dead {
    color: color-mix(in srgb, #f87171 60%, #ffffff);
    background: color-mix(in srgb, #f87171 20%, transparent);
  }
  .seed-low {
    color: color-mix(in srgb, #fbbf24 60%, #ffffff);
    background: color-mix(in srgb, #fbbf24 20%, transparent);
  }
  .seed-ok {
    color: rgba(255, 255, 255, 0.85);
    background: rgba(255, 255, 255, 0.06);
  }
  .seed-good {
    color: color-mix(in srgb, #4ade80 60%, #ffffff);
    background: color-mix(in srgb, #4ade80 20%, transparent);
  }
  .seed-badge-dead {
    background: rgba(229, 32, 76, 0.22);
    border-color: #e5204c !important;
    color: #ff8a9a;
  }
  .seed-badge-low {
    background: rgba(245, 180, 72, 0.2);
    border-color: #f5b448 !important;
    color: #ffc107;
  }
  .image-border {
    border-radius: 1.1rem;
  }
  .error-overlay {
    background: repeating-linear-gradient(-45deg, hsla(var(--black-color-hsl), 0.2), hsla(var(--black-color-hsl), 0.4) .5rem, transparent .5rem, transparent 1.25rem) !important;
  }
  .error-card {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .glow {
    border: .1rem solid;
    animation: glowPulse 1s ease-in-out infinite alternate;
    will-change: drop-shadow;
    transition: border-color 0.5s, drop-shadow 0.5s, transform 0.2s ease;
  }
  @keyframes glowPulse {
    from {
      filter: drop-shadow(0 0 .5rem currentColor);
    }
    to {
      filter: drop-shadow(0 0 .1rem currentColor);
    }
  }

  /* Behavior for narrow screens (mobile) */
  @media (max-width: 35rem) {
    .metadata-container {
      flex-direction: column !important;
    }
    .secondary-metadata {
      margin-left: 0 !important;
      justify-content: flex-start !important;
    }
  }
</style>