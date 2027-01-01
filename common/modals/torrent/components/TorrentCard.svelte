<script context='module'>
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import { click } from '@/modules/lib/click.js'
  import { fastPrettyBytes, since, matchPhrase, createListener } from '@/modules/util.js'
  import { humanDay, humanDayTime, humanTime } from '@/modules/humanDate.js'
  import LinkNote from './LinkNote.svelte'
  import { getEpisodeMetadataForMedia, getKitsuMappings } from '@/modules/anime/anime.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import { COMMON } from '@/modules/bridge.js'
  import { malDubs } from '@/modules/anime/animedubs.js'
  import { settings } from '@/modules/settings.js'
  import { remoteServerCanDownload, remoteServerLabel } from '@/modules/remoteServer/client.js'
  import { packOnlyLine, PACK_WHOLE_SIZE } from '@/modules/seasonal/grab/packWords.js'
  import ProgramFilesNote from './ProgramFilesNote.svelte'
  import { toast } from 'svelte-sonner'
  import { listEpisode } from '@/modules/anime/nextEpisode.js'
  import { Layers, BadgeCheck, HardDrive, Server, FileQuestion, AlertCircle, TriangleAlert, Award, Cast, MoreVertical } from 'lucide-svelte'
  import { hoverTip, showTouchTip } from '@/modules/lib/hoverTip.js'
  import { seederTier } from '@/modules/seasonal/grab/seedTier.js'
  import { isWeakReleaseGroup, resolveReleaseGroup } from '@/modules/anime/anitomyGroup.js'
  import { cleanReleaseBadgeText } from '@/modules/seasonal/grab/possiblyInaccurate.js'
  import { stripLanguageCodeBrackets } from '@/modules/anime/releaseTitleClean.js'
  import { detectStreamingService, stripStreamingServiceTokens } from '@/modules/seasonal/grab/releaseQuality.js'
  import { scrapeableHash, releaseHostLabel, rowMirrors } from '@/modules/seasonal/grab/modalView.js'
  import { nzbRowBlocked } from '@/modules/seasonal/grab/usenetReady.js'
  import { NOT_THIS_POST, notThisPost } from '@/modules/seasonal/grab/notThisPost.js'; import { postOf } from '@/modules/seasonal/grab/nzbJobRetry.js'

  const { reactive, init } = createListener(['torrent-button', 'torrent-safe-area'])

  /**
   * The card's palette (owner 2026-11-01: "revise the entire color palette to be more coherent"). Colour carries meaning
   * only: good / recommended, caution, bad, SeaDex, fansub, and one hue per ladder section. Technical terms (source,
   * service, codec, audio, language) share one quiet tone; resolution is graded: 1080p and up good, 720p caution, below bad.
   */
  export const CHIP_COLORS = Object.freeze({
    good: 'var(--completed-color)',
    warn: 'var(--warning-color)',
    bad: 'var(--dropped-color)',
    neutral: 'hsla(var(--white-color-hsl), 0.72)'
  })
  // The service last, in its own colour (owner 2026-11-02: "color the services ... put it ... at the end").
  const TERM_ORDER = ['resolution', 'source', 'video', 'audio', 'language', 'service']
  const SERVICE_COLORS = Object.freeze({
    Crunchyroll: '#f47521', // orange
    Netflix: '#e50914', // red
    Amazon: '#00a8e1', // Prime Video blue
    'Disney+': '#4f7cff', // Disney+ royal blue, lightened
    HIDIVE: '#00aeef', // cyan
    Hulu: '#1ce783', // green
    ABEMA: '#33c27a',
    Bilibili: '#fb7299',
    Bahamut: '#00b4d8', // Bahamut Anime Crazy cyan
    'U-NEXT': '#e0e0e0', // black-and-white brand: light grey
    ADN: '#1e90ff',
    Max: '#5b3dff',
    Funimation: '#a34ff2',
    iQIYI: '#00cc36',
    TVer: '#22b8e5',
    WeTV: '#ff6a00',
    Viki: '#2e9cff',
    Shahid: '#10c296',
    'Apple TV+': '#d1d5db', // monochrome brand: silver
    VRV: '#ffd800',
    MGTV: '#ff5f00', // Mango TV orange
    KKTV: '#e8e317',
    DMM: '#ff4d4d', // DMM red
    'Hami Video': '#00a5e3', // Hami blue
    Animax: '#e4007f',
    'Ani-One': '#ff7a00', // Ani-One orange
    AnimeLab: '#ff3b30',
    Wakanim: '#e63946',
    'LINE TV': '#06c755',
    AnimeOnegai: '#ff4f8b'
  })
  const SOURCE_TERMS = new Set(['Blu-ray', 'No subtitles', 'WEB-DL', 'WEBRip'])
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
   * The technical terms in one fixed order (resolution, source, video, audio, language, service), each once, with its colour.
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
  termMapping[' RAW '] = { text: 'No subtitles', color: 'var(--octonary-color)' }
  termMapping['RAW '] = termMapping[' RAW ']
  termMapping[' RAW'] = termMapping[' RAW ']
  termMapping['(RAW)'] = termMapping[' RAW ']
  termMapping['[RAW]'] = termMapping[' RAW ']
  termMapping.UNCENSORED = { text: 'Uncensored', color: 'var(--octonary-color)' }
  termMapping.UNCENSOR = termMapping.UNCENSORED
  // The web source a release states (owner: "colour-coded tags (HEVC, WEBRip...)"):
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
  const termKeysLongestFirst = () => {
    if (!termKeys) termKeys = Object.keys(termMapping).sort((a, b) => b.length - a.length)
    return termKeys
  }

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
    // And the CRC32 checksum: the substring scan below read "[085BDB6D]" as BD and labelled a HIDIVE WEB-DL "Blu-ray".
    if (fileName) fileName = fileName.replace(/[[(][0-9a-f]{8}[\])]/gi, '')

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

      // Dashes left with nothing between them once terms are cut: 'Episode 98 - - - ENG' -> 'Episode 98 - ENG'
      .replace(/(?:\s+-){2,}(?=\s|$)/g, ' -')
      .replace(/\s+-\s*$/, '')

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
  import { onDestroy, tick } from 'svelte'
  import { registerBackOverlay } from '@/modules/navigation.js'
  import { portal, clampMenuPosition, openedByKeys, createMenuFocusKeeper } from '@/modules/lib/contextMenu.js'
  import { effectivePreferredGroup, groupsMatch, groupAffinityVersion } from '@/modules/seasonal/grab/groupAffinity.js'
  import { releaseCardFacts, releaseCardLabels } from '@/modules/seasonal/grab/modalCard.js'
  import { releaseIndexManifest } from '@/modules/seasonal/grab/releaseIndexClient.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { cutText } from '@/modules/lib/cutText.js'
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
  /** @type {((r: any) => void) | null} Cast this release directly onto the connected TV. */
  export let castToTv = null
  /** True while the destination toggle is set to cast to TV. */
  export let castArmed = false
  /** Display name of the target TV device. */
  export let tvTargetName = ''
  /** @type {((r: any) => void) | null} Show this release's third-party mirror links. */
  export let openMirrors = null
  /** @type {((r: any, groupName: string) => void) | null} Show all non-batch episodes from this release's group. */
  export let openGroupEpisodes = null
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

  // What the card says about the row, and its labels. A row the index served (`POST /rank`, rankedModal.js `served`) says what the
  // server worked out for it; an installed extension's row is described here (`modalCard.js`).
  $: facts = result?.served ? servedCardFacts(result, type) : releaseCardFacts(result, { media, episode, type, preferredHit })
  $: ({ sectionLabel, groupName, pageUrl, packSize, seeds, seedInfo, showSeeders } = facts)
  // The index's count with no live check after it, measured over a day ago: dimmed, its age on hover. An unknown count stays
  // "Seeders unknown".
  $: countAt = !result?.seedersCheckedAt && result?.seedersAt != null ? new Date(result.seedersAt) : null
  $: oldCount = seeds != null && !!countAt && Number.isFinite(countAt.getTime()) && Date.now() - countAt.getTime() > 86_400_000
  // A Usenet release this app cannot download (owner 2026-11-06: listed, never hidden): its chip says what is missing, in plain words.
  $: blocked = nzbRowBlocked(result, $settings.seasonal?.usenet)
  $: labels = [
    ...(torboxCached && type !== 'error' && !result?.privateTracker && !isRemote ? [{ text: '⚡ Instant', cls: 'chip-torbox', title: 'Cached on TorBox: instant playback and full-speed download' }] : []),
    ...(blocked ? [{ text: blocked.label, cls: 'chip-neutral' }] : []),
    ...(result?.served
      ? [...(reason?.badge ? [{ text: cleanReleaseBadgeText(reason.badge), cls: reason.cls || 'chip-warn', title: reason.why || undefined }] : []), ...result.served.labels.map((l) => ({ ...l, text: cleanReleaseBadgeText(l.text) }))]
      : releaseCardLabels(result, facts, { type, reason, preferredHit, groupPref }).map((l) => ({ ...l, text: cleanReleaseBadgeText(l.text) })))
  ]

  /**
   * The facts of a served row: the server's group name, size per episode, page and seeder badge. A count the viewer checked by hand
   * since (`seedersCheckedAt`) colours the badge by that count.
   * @param {any} r @param {string} cardType
   */
  function servedCardFacts (r, cardType) {
    const seeds = r.seeders == null ? null : (Number(r.seeders) || 0)
    const tier = seederTier(seeds)
    return {
      sectionLabel: r.served.sectionLabel || '',
      groupName: resolveReleaseGroup(r.served.groupName || r.parseObject?.release_group, r.title || r.served.displayName || ''),
      pageUrl: cardType === 'error' ? '' : (r.pageUrl || r.toshoUrl || ''),
      packSize: r.served.packSize,
      seeds,
      seedInfo: r.seedersCheckedAt || !r.served.seedTier ? tier : { ...tier, tier: r.served.seedTier },
      showSeeders: !!r.served.showSeeders,
      dropTerm: ''
    }
  }

  export let type = 'default'
  /** A proven release nobody could count (a listed 0 included): the badge says "Seeders unknown" until checked by hand. */
  export let seedersUnknown = false
  /** Usenet can download (enabled and a download client set): only then is DIRECT offered. */
  export let usenetReady = false
  /** `{ badge, why, cls }` for a "Possibly inaccurate" row (`cls`: its chip colour); null elsewhere. @type {{ badge: string, why?: string, cls?: string } | null} */
  export let reason = null
  export let countdown = -1
  /** True when TorBox reports this release's infohash as cached for instant streaming/downloads. */
  export let torboxCached = false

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
  const isSpoiler = hasSpoiler && (media?.mediaListEntry?.progress ?? 0) < listEpisode(episode, media?.id)

  $: errorType = type === 'error' ? (result.title?.match(/no results|no matching|none were usable|extension is not enabled/i) ? 'warning' : 'error') : ''

  let scorePeek = false
  let cardHovered = false
  // The score peek is the server's (the rows and the sum its list sorted by); an installed extension's row has no Shiro score.
  $: scoreTable = scorePeek && result?.served?.scoreBreakdown ? result.served.scoreBreakdown : { rows: [], total: 0 }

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
  /** @type {HTMLElement | null} */
  let menuLayerEl = null
  // An Android TV streams and keeps nothing (owner rule R528, review of 4 Dec): a click there always plays, and only the episode
  // watched is fetched from a download of several. On webOS TV (no local torrent worker), clicks offload to a paired PC.
  $: clickAction = SUPPORTS.isWebOS ? ($remoteServerCanDownload ? 'download' : 'none') : (SUPPORTS.isAndroid ? 'play' : ($settings.torrentClickAction || 'download'))
  // A download of several episodes: the row says that only this one is downloaded (packWords.js).
  $: packOnly = result?.batch && packSize ? packOnlyLine({ episode, streamed: SUPPORTS.isTV || $settings.torrentStreamedDownload !== false }) : ''
  $: isRemote = result?.kind === 'remote' || !!result?.source?.remote
  $: isLocalSaved = result?.kind === 'localFile' || result?.kind === 'offline'
  $: hasTorrent = !isRemote && !isLocalSaved && result?.kind !== 'nzb' && !!result?.link
  $: hasNzb = !SUPPORTS.isAndroid && !SUPPORTS.isWebOS && !isRemote && !isLocalSaved && (result?.kind === 'nzb' || !!result?.nzbUrl)
  // Why the row is trusted: a group the user trusts, a curated pick, or a trusted uploader flag from the connected source.
  $: curatedTip = $releaseIndexManifest?.copy?.curatedTip || 'Curated release'
  $: trustedUploaderTip = $releaseIndexManifest?.copy?.trustedUploaderTip || 'Trusted uploader'
  $: trustTip = result?.trustedBy === 'group' ? 'A group you trust' : result?.trustedBy === 'seadex' ? curatedTip : result?.kind === 'nzb' ? 'Trusted' : trustedUploaderTip
  /** @param {MouseEvent} e */
  async function openMenu (e) {
    // A private-tracker-only release has nothing the app can do with it (never downloaded: a session safety addition to
    // the owner's 2026-11-03 own-section rule).
    if (type === 'error' || result?.privateTracker) return
    menuX = e.clientX
    menuY = e.clientY
    menuByKeys = openedByKeys()
    menuOpen = true
    await tick()
    const pos = clampMenuPosition(menuEl, menuLayerEl, menuX, menuY)
    if (pos) {
      menuX = pos.x
      menuY = pos.y
    }
  }
  // A keyboard or a TV remote: the menu opens on its first item, and closed (Esc, Back, or a pick that stays on the page) it gives
  // the focus back to what opened it; it fell to the page body, from where the remote had to find its way again (review of 3 Dec).
  // Opened with a mouse, the focus stays where it was.
  let menuByKeys = false
  const menuFocus = createMenuFocusKeeper({
    frame: () => menuEl,
    isOpen: () => menuOpen,
    isByKeys: () => menuByKeys
  })
  $: menuFocus(menuOpen)
  let unregBack = null
  $: if (menuOpen) {
    if (!unregBack) unregBack = registerBackOverlay(() => { menuOpen = false; return true })
  } else if (unregBack) {
    unregBack()
    unregBack = null
  }
  onDestroy(() => { unregBack?.(); unregBack = null })
  /** @param {() => void} action */
  function fromMenu (action) {
    menuOpen = false
    action()
  }

  function showBadgeTip (event, text) {
    if (!text) return
    showTouchTip(event.currentTarget, text, { touchX: event.clientX, touchY: event.clientY })
  }

  function onCardActivate () {
    if (type === 'error' || result?.privateTracker) return
    if (castArmed && castToTv && !SUPPORTS.isTV && result?.kind !== 'nzb') return castToTv(result)
    if (isRemote || isLocalSaved) return play(result)
    if (SUPPORTS.isWebOS) {
      if ($remoteServerCanDownload && hasTorrent && typeof queue === 'function') return queue(result, 'torrent')
      return play(result)
    }
    // The click action setting (owner 2026-11-01). On Android (Phone & TV) tapping a release plays immediately instead of queueing a download.
    const action = SUPPORTS.isAndroid ? 'play' : settings.value?.torrentClickAction
    if (action === 'play' && hasTorrent) return play(result)
    if (SUPPORTS.isTV) return
    if (typeof queue === 'function') queue(result)
    else play(result)
  }
  /** A raw row's date, as a Nyaa listing writes it: 2026-11-02 14:02 (local time). */
  function rawDate (value) {
    const d = new Date(value)
    if (!value || !Number.isFinite(d.getTime())) return ''
    // The viewer's own short date and clock (humanDate.js; owner 2026-11-13: dates and the clock follow the patterns set by
    // hand in Windows): "2026-11-02 14:02" where Windows is set so.
    return `${humanDay(d, { weekday: false, relative: false, shortMonth: true })} ${humanTime(d)}`
  }
  /** @param {unknown} n */
  const rawCount = (n) => (n == null || n === '' || !Number.isFinite(Number(n)) ? '–' : String(n))

  /** The release's page on its listing site (nyaa, Anime Tosho, ...), in the system browser (owner 2026-11-03: "just open the listing page"). */
  function openListing () {
    if (SUPPORTS.isTV || !pageUrl) return
    let safeUrl = ''
    try {
      const u = new URL(String(pageUrl).trim())
      if (u.protocol === 'http:' || u.protocol === 'https:') safeUrl = u.href
    } catch {}
    if (!safeUrl) return
    COMMON.openURI(safeUrl)
    toast.message('Opened in your browser', { duration: 3_000 })
  }

  async function showInFolder () {
    if (await COMMON.revealInFolder(result.localFilePath).catch(() => false)) return
    toast.error('Could not open the folder', { description: 'The file is gone, or the drive it is on is not connected.' })
  }

  let card
  let cardW = 0
  let cardH = 0
  let countdownActive = false
  let countdownRunId = 0
  let countdownDurationSec = 5
  let lastCountdownVal = -1
  let lastCountdownKey = ''
  $: {
    const nowActive = countdown > -1
    const cardKey = String(result?.key || result?.hash || result?.title || '')
    if (nowActive && (!countdownActive || countdown > lastCountdownVal || cardKey !== lastCountdownKey)) {
      countdownDurationSec = Math.max(1, Number(countdown) || 5)
      countdownRunId += 1
    }
    countdownActive = nowActive
    lastCountdownVal = nowActive ? Number(countdown) : -1
    lastCountdownKey = cardKey
  }
</script>

<svelte:window on:keydown={onWindowKey} on:keyup={onWindowKey} />
{#if menuOpen}
  <div class='menu-layer menu-open' class:phone-action-layer={$phoneLayout} bind:this={menuLayerEl} use:portal>
    <button type='button' class='menu-backdrop' aria-label='Close menu' on:click={() => { menuOpen = false }} on:contextmenu|preventDefault={() => { menuOpen = false }} />
    <div bind:this={menuEl} class='card-menu' class:phone-action-sheet={$phoneLayout} style={!$phoneLayout ? `left: ${menuX}px; top: ${menuY}px;` : ''} role='menu'>
      {#if isRemote}
        <button type='button' class='card-menu-item' role='menuitem' on:click={() => fromMenu(() => play(result))}>
          <span class='menu-item-text' use:cutText>Stream from {result.source?.serverLabel || $remoteServerLabel || 'server'}</span>
          <span class='menu-gesture'>default</span>
        </button>
        {#if castToTv && !SUPPORTS.isTV}
          <button type='button' class='card-menu-item' role='menuitem' on:click={() => fromMenu(() => castToTv(result))}>
            <span class='menu-item-text' use:cutText>Play on {tvTargetName || 'TV'}</span>
            <span class='menu-gesture'>TV</span>
          </button>
        {/if}
      {:else if isLocalSaved}
        <button type='button' class='card-menu-item' role='menuitem' on:click={() => fromMenu(() => play(result))}>
          <span class='menu-item-text'>{result?.kind === 'offline' ? 'Play saved offline copy' : 'Play local file'}</span>
          <span class='menu-gesture'>default</span>
        </button>
        {#if result?.localFilePath && !SUPPORTS.isAndroid}
          <button type='button' class='card-menu-item' role='menuitem' on:click={() => fromMenu(showInFolder)}>
            <span class='menu-item-text'>Show in folder</span>
          </button>
        {/if}
      {:else}
      {#if hasTorrent && !SUPPORTS.isWebOS}
        <!-- Plays in Shiro's player right away, downloading as it plays. -->
        <button type='button' class='card-menu-item' role='menuitem' on:click={() => fromMenu(() => play(result))}>
          <span class='menu-item-text'>Play now</span>
          {#if clickAction === 'play'}<span class='menu-gesture'>default</span>{/if}
        </button>
        {#if castToTv && !SUPPORTS.isTV}
          <button type='button' class='card-menu-item' role='menuitem' on:click={() => fromMenu(() => castToTv(result))}>
            <span class='menu-item-text' use:cutText>Play on {tvTargetName || 'TV'}</span>
            <span class='menu-gesture'>TV</span>
          </button>
        {/if}
      {/if}
      <div class='menu-sep' />
      <!-- An Android TV offers no local downloads (owner rule R528, review of 4 Dec); when paired with a PC or custom server (item 2.51),
           the menu offers offloading the download there. -->
      {#if hasTorrent && (!SUPPORTS.isTV || $remoteServerCanDownload)}
        <button type='button' class='card-menu-item' role='menuitem' on:click={() => fromMenu(() => queue?.(result, 'torrent'))}>
          <span class='menu-item-text' use:cutText>{SUPPORTS.isTV ? `Download on ${$remoteServerLabel}` : 'Download (torrent)'}</span>
          {#if !SUPPORTS.isTV && clickAction === 'download' && defaultRoute === 'torrent'}<span class='menu-gesture'>default</span>{/if}
        </button>
      {/if}
      {#if hasNzb}
        <button type='button' class='card-menu-item' role='menuitem' disabled={!usenetReady || !!blocked} use:hoverTip={!usenetReady ? 'Set up Usenet in Settings → Seasonal' : undefined} on:click={() => fromMenu(() => queue?.(result, 'nzb'))}>
          <span class='menu-item-text'>Download (Usenet)</span>
          {#if !usenetReady}<span class='menu-gesture'>not set up</span>{:else if blocked}<span class='menu-gesture'>{blocked.label.charAt(0).toLowerCase() + blocked.label.slice(1)}</span>{:else if clickAction === 'download' && defaultRoute === 'nzb'}<span class='menu-gesture'>default</span>{/if}
        </button>
      {/if}
      {#if hasNzb && postOf(result) && media?.id && episode != null && Number(episode) >= 0}<button type='button' class='card-menu-item' role='menuitem' on:click={() => fromMenu(() => notThisPost({ post: postOf(result), mediaId: media.id, episode: Number(episode) }))}><span class='menu-item-text'>{NOT_THIS_POST}</span></button>{/if}
      {#if openGroupEpisodes && !result.batch && groupName && groupName !== '–' && (!SUPPORTS.isTV || $remoteServerCanDownload)}
        <button type='button' class='card-menu-item' role='menuitem' on:click={() => fromMenu(() => openGroupEpisodes?.(result, groupName))}>
          <span class='menu-item-text' use:cutText>All episodes from {groupName}…</span>
        </button>
      {/if}
      <div class='menu-sep' />
      {#if openMirrors && !SUPPORTS.isTV && (hasTorrent || result.toshoUrl || result.mirrors?.length || pageUrl)}
        <button type='button' class='card-menu-item' role='menuitem' on:click={() => fromMenu(() => openMirrors?.(result))}><span class='menu-item-text'>Download from a website…</span></button>
      {/if}
      {#if pageUrl && !SUPPORTS.isTV}
        <button type='button' class='card-menu-item' role='menuitem' on:click={() => fromMenu(openListing)}><span class='menu-item-text'>Open its page on the site</span></button>
      {/if}
      {#if hasTorrent && !SUPPORTS.isTV}
        <button type='button' class='card-menu-item' role='menuitem' on:click={() => fromMenu(() => copyToClipboard(result.link, 'download link'))}><span class='menu-item-text'>Copy download link</span></button>
      {/if}
      {/if}
    </div>
  </div>
{/if}
{#if type === 'raw'}
  <!-- One line of the "All releases" listing (ReleaseSearch's raw table): the release as its source lists it, no labels, so the
       name is the raw name. Click and right-click do what the card's do. -->
  <div class='raw-row tv-focus-flat' role='row' tabindex='0' class:raw-dead={(result.seeders != null && Number(result.seeders) === 0) || !!blocked} use:click={onCardActivate} on:contextmenu|preventDefault={openMenu} data-held-menu>
    <span class='raw-cell raw-source' use:cutText>{result.source?.remote ? result.source.name : (result.source?.managed ? (result.source.offline ? 'Offline' : 'This device') : (releaseHostLabel(result) || '–'))}</span>
    <span class='raw-cell raw-name' use:cutText>{result.title || ''}</span>
    <span class='raw-cell raw-num'>{result.size ? fastPrettyBytes(result.size) : '–'}</span>
    <span class='raw-cell raw-num' use:hoverTip={result.dateKnown !== false && result.date && Number.isFinite(new Date(result.date).getTime()) ? since(new Date(result.date)) : undefined}>{result.dateKnown === false ? '–' : rawDate(result.date) || '–'}</span>
    <span class='raw-cell raw-num raw-seed'>{rawCount(result.seeders)}</span>
    <span class='raw-cell raw-num'>{rawCount(result.downloads)}</span>
  </div>
{:else}
<div
  class='card bg-dark p-15 d-flex mx-0 mb-10 mt-0 position-relative'
  class:pointer={type !== 'error'}
  class:scale={type !== 'error'}
  class:not-reactive={!$reactive || type === 'error'}
  class:countdown-active={countdownActive}
  class:error-card={type === 'error'}
  bind:clientWidth={cardW}
  bind:clientHeight={cardH}
  role='button'
  tabindex='0'
  use:click={onCardActivate}
  on:contextmenu|preventDefault={openMenu} data-held-menu
  on:pointerenter={onCardPointerEnter}
  on:pointermove={onCardPointerMove}
  on:pointerleave={onCardPointerLeave}
  class:score-peeking={scorePeek}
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
    <div class='position-absolute w-full h-full overflow-hidden error-overlay z-5 pointer-events-none' class:d-none={type !== 'error'}/>
    <div class='position-absolute w-full h-full overflow-hidden image-border'>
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
    <div class='position-absolute card-gradient-overlay opacity-transition-hack' style='background: var(--torrent-card-gradient);' />
  </div>
  <div class='d-flex pl-10 flex-column justify-content-between w-full h-auto position-relative card-column' style='min-height: {scorePeek ? "13.5rem" : "10rem"}; min-width: 0;'>
    <div class='d-flex w-full align-items-center'>
      {#if type === 'error'}
        <div class='d-flex align-items-center justify-content-center mr-10 z-1' class:text-warning-dim={errorType === 'warning'} class:text-danger-dim={errorType === 'error'}>
          <svelte:component this={errorType === 'warning' ? AlertCircle : TriangleAlert} size='2.5rem' />
        </div>
      {:else if result.seadex}
        <button type='button' class='card-info-btn torrent-button d-flex align-items-center justify-content-center mr-10 z-1 seadex-mark' title={curatedTip} aria-label={curatedTip} tabindex={SUPPORTS.isTV ? -1 : 0} on:click|stopPropagation={(e) => showBadgeTip(e, curatedTip)}>
          <Award size='2.5rem' />
        </button>
      {:else if result.trusted}
        <!-- Sized to the group name, in the chip palette's green (owner 2026-11-03: the loud green check did not fit the app).
             The tooltip says why: Nyaa's flag on the uploader, or a group the user trusts by name (`trustedBy: 'group'`). -->
        <button type='button' class='card-info-btn torrent-button d-flex align-items-center justify-content-center mr-10 z-1 trust-mark' title={trustTip} aria-label={trustTip} tabindex={SUPPORTS.isTV ? -1 : 0} on:click|stopPropagation={(e) => showBadgeTip(e, trustTip)}>
          <BadgeCheck size='2.2rem' />
        </button>
      {/if}
      <div class='font-size-22 font-weight-bold d-flex align-items-center mw-0 flex-shrink-1 group-name-wrap' class:text-warning-dim={errorType === 'warning'} class:text-danger-dim={errorType === 'error'}>
        <span class='text-truncate' use:cutText>
          {#if type === 'error'}
            {result.source?.name || '–'}
          {:else}
            {groupName || '–'}
          {/if}
        </span>
        {#if countdownActive}
          <span class='countdown-chip ml-10 flex-shrink-0'>{countdown}s</span>
        {/if}
      </div>
      <!-- The row's actions, apart from its labels (owner 2026-11-01: LINKS sat among the chips and the card took its click).
           `torrent-button` keeps the card from activating, as it does for the play button. -->
      {#if type !== 'error'}
        <div class='d-flex align-items-center ml-auto z-1 card-actions'>
          {#if result.batch}
            <button type='button' class='card-info-btn batch-badge torrent-button d-inline-flex align-items-center mr-10' title='Batch release: several episodes in one download' aria-label='Batch release: several episodes in one download' tabindex={SUPPORTS.isTV ? -1 : 0} on:click|stopPropagation={(e) => showBadgeTip(e, 'Batch release: several episodes in one download')}>
              <Layers size='1.35rem' />
              <span>Batch</span>
            </button>
          {/if}
          {#if result.source?.icon && result.source.icon !== 'none'}
            <button type='button' class='card-info-btn torrent-button d-flex mr-10' title={result.source.name} aria-label={result.source.name} tabindex={SUPPORTS.isTV ? -1 : 0} on:click|stopPropagation={(e) => showBadgeTip(e, result.source.name)}>
              <img class='wh-25' src={(!result.source.icon.startsWith('http') && !result.source.icon.startsWith('data:image') ? 'data:image/png;base64,' : '') + result.source.icon} alt={result.source.name} on:error={(e) => { e.currentTarget.style.display = 'none' }}>
            </button>
          {:else if result.source?.remote}
            {@const remoteTip = result.source.serverUrl ? `${result.source.name} (${result.source.serverUrl})` : result.source.name}
            <button type='button' class='card-info-btn torrent-button d-flex mr-10 remote-source-icon' title={remoteTip} aria-label={remoteTip} tabindex={SUPPORTS.isTV ? -1 : 0} on:click|stopPropagation={(e) => showBadgeTip(e, remoteTip)}>
              <Server size='2.2rem'/>
            </button>
          {:else if result.source?.managed}
            <button type='button' class='card-info-btn torrent-button d-flex mr-10' title={result.source.name} aria-label={result.source.name} tabindex={SUPPORTS.isTV ? -1 : 0} on:click|stopPropagation={(e) => showBadgeTip(e, result.source.name)}>
              <HardDrive size='2.2rem'/>
            </button>
          {/if}
          <!-- The button only when the row has mirrors (owner 2026-11-09: "Display only Mirrors button when there are mirrors");
               the right-click menu's Mirrors… still looks a release up. -->
          <!-- Not on an Android TV, which offers no downloads (owner rule R528, review of 4 Dec). -->
          {#if openMirrors && !SUPPORTS.isTV && rowMirrors(result).length > 0}
            <button
              type='button'
              class='torrent-button ui-btn ui-btn-quiet ui-btn-sm mirror-btn'
              on:click|stopPropagation={() => openMirrors(result)}
            >
              Direct download
            </button>
          {/if}
          {#if castToTv && !SUPPORTS.isTV && result?.kind !== 'nzb' && result?.kind !== 'offline' && result?.kind !== 'localFile'}
            <button
              type='button'
              class='torrent-button ui-btn ui-btn-quiet ui-btn-icon cast-btn ml-10'
              class:is-armed={castArmed}
              use:hoverTip={`Play on ${tvTargetName || 'TV'}`}
              aria-label='Cast to TV'
              on:click|stopPropagation={() => castToTv(result)}
            >
              <Cast size='1.8rem' strokeWidth='2.2' />
            </button>
          {/if}
          {#if $phoneLayout && !result?.privateTracker}
            <button
              type='button'
              class='torrent-button ui-btn ui-btn-quiet ui-btn-icon cast-btn ml-5'
              aria-label='More release options'
              on:click|stopPropagation={openMenu}
            >
              <MoreVertical size='1.8rem' strokeWidth='2.2' />
            </button>
          {/if}
        </div>
      {:else}
        <div class='d-flex z-1 ml-auto'>
          {#if result.source?.icon && result.source.icon !== 'none'}
            <img class='wh-25' src={(!result.source.icon.startsWith('http') && !result.source.icon.startsWith('data:image') ? 'data:image/png;base64,' : '') + result.source.icon} alt={result.source.name} use:hoverTip={result.source.name} on:error={(e) => { e.currentTarget.style.display = 'none' }}>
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
        <span class='overflow-hidden text-truncate' title={result.title} data-tip-overflow use:cutText>{result.title}</span>
      {:else if result.served}
        <span class='overflow-hidden text-truncate' use:cutText>{result.served.displayName || '–'}</span>
      {:else}
        {#await simplifyFilename({ media, episode }, result.parseObject || {}) then fileName}
          <span class='overflow-hidden text-truncate' use:cutText>{fileName}</span>
        {/await}
      {/if}
    </div>
    {#if type !== 'error'}
      <!-- z-1: above the card's border overlay, so the seeder badge takes its click and the chips show their tooltips. -->
      <div class='metadata-container d-flex w-full align-items-start font-size-14 position-relative z-1' style='line-height: 1;'>
        <div class='primary-metadata py-5 d-flex flex-row align-items-center flex-wrap gap-5'>
          <!-- A pack shows what the wanted episode weighs (owner 2026-11-02: "just the weight of an episode from a pack"); the
               whole pack is its tooltip. `~` marks the estimate: the pack over the episodes it covers. -->
          <!-- And it says in words that only this episode is downloaded (owner 2026-08-10: "user can think we are downloading
               the whole batch while we not so we should indicate that somehow"): text of the row, not a hover text. -->
          {#if packSize?.perEpisode}
            <div class='text-light d-flex align-items-center text-nowrap pack-only' use:hoverTip={`All episodes together: ${fastPrettyBytes(result.size)}`}> {#if packOnly}<span class='pack-words'>{packOnly}:&nbsp;</span>{/if}{packSize.estimate ? '~' : ''}{fastPrettyBytes(packSize.perEpisode)}</div>
          {:else}
            <!-- A size nobody stated is a dash, never "0 B" (owner: no made-up numbers). A pack with nothing to divide its
                 size by shows the whole download's size, and says that it is the whole. -->
            <div class='text-light d-flex align-items-center text-nowrap pack-only'>{#if packOnly}<span class='pack-words'>{packOnly}.&nbsp;</span>{PACK_WHOLE_SIZE}&nbsp;{/if}{Number(result.size) > 0 ? fastPrettyBytes(result.size) : '–'}</div>
          {/if}
          {#if showSeeders}
            <div class='text-light d-flex align-items-center text-nowrap meta-dot'>&nbsp;•&nbsp;</div>
            <!-- A button when the row can be scraped (clicking the badge asks the trackers); a plain label otherwise. -->
            <svelte:element
              this={canScrape ? 'button' : 'div'}
              type={canScrape ? 'button' : undefined}
              role={canScrape ? undefined : 'status'}
              tabindex={canScrape && SUPPORTS.isTV ? -1 : undefined}
              class='seeders-pill d-flex align-items-center text-nowrap font-weight-bold' class:torrent-button={canScrape}
              class:seed-dead={seedInfo.tier === 'dead' && !seedersUnknown}
              class:seed-low={seedInfo.tier === 'low' && !seedersUnknown}
              class:seed-ok={seedInfo.tier === 'ok'}
              class:seed-good={seedInfo.tier === 'good'}
              class:seed-button={canScrape}
              class:seed-old={oldCount}
              use:hoverTip={oldCount ? `Counted ${since(countAt)}` : canScrape ? (seeds == null || seedersUnknown ? 'Count the seeders' : 'Count again') : (seedInfo.tier === 'low' ? seedInfo.label : undefined)}
              on:click|stopPropagation={onSeederBadge}
            >
              {#if checkingSeeders}
                Checking…
              {:else if seeds == null || seedersUnknown}
                Seeders unknown
              {:else}
                {seeds} {seeds === 1 ? 'Seeder' : 'Seeders'}
              {/if}
            </svelte:element>
          {/if}
          <div class='text-light d-flex align-items-center text-nowrap meta-dot'>&nbsp;•&nbsp;</div>
          <!-- svelte-ignore a11y-no-noninteractive-tabindex -->
          <div class='text-light d-flex align-items-center text-nowrap' use:hoverTip={result.dateKnown === false ? undefined : humanDayTime(result.date) || undefined} tabindex={SUPPORTS.isTV || result.dateKnown === false || !humanDayTime(result.date) ? undefined : 0}>{result.dateKnown === false || !Number.isFinite(new Date(result.date).getTime()) ? '–' : since(new Date(result.date))}</div>
          <ProgramFilesNote files={result.dangerousFiles} />
        </div>
        <div class='secondary-metadata d-flex flex-wrap ml-auto justify-content-end gap-5'>
          <!-- One fixed order, left to right (owner 2026-11-01: "places of badges predictable"): why the row is unsure, why it
               is placed here, warnings, then the release's technical terms with the streaming service last (`orderedTerms`). A label that would repeat another
               is left out: the Curated chip says what the ladder's "SeaDex" would, the "Fansub" section what the Fansub chip
               would, the "Blu-ray" section what the Blu-ray term would, and Last used / Pinned what "Recent" would.
               `judgeModalResults` never crowns a curated row and `crownBestRelease` re-asserts it, so Best Release and the
               SeaDex chip never meet on one card. -->
          {#each labels as label}
            <!-- A chip with an explanation takes focus on desktop/keyboard; on TV, keep D-pad gliding cleanly between release cards. -->
            <!-- svelte-ignore a11y-no-noninteractive-tabindex -->
            <div class='rounded px-10 py-5 text-nowrap font-weight-bold d-flex align-items-center chip {label.cls}' use:hoverTip={label.title} tabindex={!SUPPORTS.isTV && label.title ? 0 : undefined}>{label.text}</div>
          {/each}
          {#if result.served?.terms?.length}
            {#each result.served.terms as term}
              <div class='rounded px-10 py-5 text-nowrap font-weight-bold d-flex align-items-center chip' style={term.chip ? `--chip: ${term.chip}` : undefined}>{term.text}</div>
            {/each}
          {:else}
            {#await sanitiseTerms({ media, episode }, result.parseObject || { file_name: result.title || '' }) then termObjects}
              {#each orderedTerms(termObjects, { drop: facts.dropTerm }) as term}
                <div class='rounded px-10 py-5 text-nowrap font-weight-bold d-flex align-items-center chip' style={term.chip ? `--chip: ${term.chip}` : undefined}>{term.text}</div>
              {/each}
            {/await}
          {/if}
        </div>
      </div>
    {/if}
    <LinkNote {result} />
  </div>
  <div bind:this={card} class='position-absolute card-highlight-overlay bd-highlight opacity-transition-hack' class:border-warning-dim={errorType === 'warning'} class:border-danger-dim={errorType === 'error'} />
  {#if countdownActive && cardW > 4 && cardH > 4}
    {#key countdownRunId}
      <svg class='countdown-outline' viewBox='0 0 {cardW} {cardH}' aria-hidden='true'>
        <rect class='countdown-track' x='1' y='1' width={Math.max(1, cardW - 2)} height={Math.max(1, cardH - 2)} rx='4' ry='4' />
        <rect class='countdown-progress' x='1' y='1' width={Math.max(1, cardW - 2)} height={Math.max(1, cardH - 2)} rx='4' ry='4' pathLength='100' style='animation-duration: {countdownDurationSec}s;' />
      </svg>
    {/key}
  {/if}
</div>
{/if}

<style>
  /* The grid columns come from the table (`--raw-cols` on ReleaseSearch's .raw-table), so header and rows line up. */
  .raw-row {
    display: grid;
    grid-template-columns: var(--raw-cols);
    align-items: center;
    min-height: 2.6rem;
    cursor: pointer;
    border-top: 1px solid hsla(var(--white-color-hsl), 0.05);
  }
  .raw-row:nth-child(even) {
    background: hsla(var(--white-color-hsl), 0.025);
  }
  @media (hover: hover) {
    .raw-row:hover {
      background: hsla(var(--white-color-hsl), 0.08);
      outline: none;
    }
  }
  .raw-row:focus-visible {
    background: hsla(var(--white-color-hsl), 0.08);
    outline: none;
  }
  /* Native Android TV Tier 5 raw release rows & Tier 1C release cards (clean elevation & inversion, zero boxy border). */
  :global(:root.tv) .raw-row:focus .raw-cell,
  :global(:root.gamepad-nav) .raw-row:focus .raw-cell {
    color: var(--tv-ink-focus) !important;
  }
  :global(:root.tv) .scale,
  :global(:root.gamepad-nav) .scale {
    position: relative;
    isolation: isolate;
    border-radius: var(--tv-radius-card, 0.4rem) !important;
    transition: transform var(--tv-out, 120ms) var(--tv-ease-out, cubic-bezier(0.4, 0, 1, 1)), background-color 110ms ease;
  }
  :global(:root.tv) .scale::before,
  :global(:root.gamepad-nav) .scale::before {
    content: '';
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: -1;
    border-radius: inherit;
    pointer-events: none;
    box-shadow: var(--tv-shadow-card);
    opacity: 0;
    transition: opacity var(--tv-out, 120ms) var(--tv-ease-out, ease);
  }
  :global(:root.tv) .scale:focus,
  :global(:root.gamepad-nav) .scale:focus {
    z-index: 8;
    outline: none !important;
    background-color: var(--tv-fill-row, hsla(var(--white-color-hsl), 0.2)) !important;
    box-shadow: none !important;
    transition: transform var(--tv-in, 180ms) var(--tv-ease, cubic-bezier(0.22, 1, 0.36, 1)), background-color 110ms ease;
    transform: scale(1.025);
  }
  :global(:root.tv) .scale:focus::before,
  :global(:root.gamepad-nav) .scale:focus::before {
    transition: opacity var(--tv-in, 180ms) var(--tv-ease, ease);
    opacity: 1;
  }
  .raw-cell {
    padding: 0.35rem 0.8rem;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .raw-source {
    color: var(--dm-muted-text-color);
  }
  .raw-name {
    color: var(--dm-base-text-color);
  }
  .raw-num {
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: var(--dm-muted-text-color);
  }
  .raw-seed {
    color: var(--completed-color);
  }
  .raw-dead .raw-name {
    opacity: 0.6;
  }
  .score-peeking {
    overflow: hidden;
  }
  .score-peek {
    position: absolute;
    top: 0.45rem;
    right: 0.45rem;
    bottom: 0.45rem;
    left: 0.45rem;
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
  .card {
    border-radius: var(--base-border-radius, 0.4rem);
  }
  .card-gradient-overlay,
  .card-highlight-overlay {
    border-radius: var(--base-border-radius, 0.4rem);
  }
  .scale {
    transition: transform 0.2s ease;
  }
  @media (hover: hover) {
    .scale:hover {
      transform: scale(1.015);
    }
  }
  .seadex-mark {
    color: var(--current-color);
  }
  .trust-mark { color: var(--completed-color); }
  .seadex-badge { --chip: var(--current-color); }
  .chip.seadex-badge-best { background: hsla(var(--tertiary-color-hsl), 0.32); }
  @supports (color: color-mix(in srgb, red, blue)) {
    .trust-mark { color: color-mix(in srgb, var(--completed-color) 55%, hsl(var(--white-color-hsl))); }
    .chip.seadex-badge-best { background: color-mix(in srgb, var(--chip) 32%, transparent); }
  }
  .seeders-pill {
    font-size: 1.2rem;
    font-weight: 600;
    line-height: 1;
    letter-spacing: 0.01em;
    padding: 0.35rem 0.65rem;
    border-radius: var(--base-border-radius, 0.4rem);
    font-variant-numeric: tabular-nums;
  }
  /* The pill as a control: outline-less chip with plain lighter fill on hover. */
  .seed-button {
    border: 0;
    cursor: pointer;
    font-family: inherit;
    transition: background-color 0.14s ease;
  }
  @media (hover: hover) {
    .seed-button:hover {
      background: var(--surface-hover);
    }
  }
  /* Every label chip: subtle borderless Design Canvas pill tinted cleanly by semantic `--chip`. */
  .chip {
    font-size: 1.15rem;
    font-weight: 600 !important;
    line-height: 1;
    padding: 0.4rem 0.7rem !important;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem) !important;
    background: hsla(var(--white-color-hsl), 0.08);
    color: var(--chip, hsla(var(--white-color-hsl), 0.85));
  }
  @supports (color: color-mix(in srgb, red, blue)) {
    .chip {
      background: color-mix(in srgb, var(--chip, hsl(var(--white-color-hsl))) 12%, hsla(var(--white-color-hsl), 0.04));
      color: color-mix(in srgb, var(--chip, hsl(var(--white-color-hsl))) 62%, hsl(var(--white-color-hsl)));
    }
  }
  /* One colour per ladder section, so the head of the list reads as its sections. */
  .chip-good { --chip: var(--completed-color); }
  .chip-torbox { --chip: var(--septenary-color, var(--completed-color)); }
  .chip-warn { --chip: var(--warning-color); }
  .chip-bad { --chip: var(--dropped-color); }
  .chip-neutral {
    --chip: hsla(var(--white-color-hsl), 0.72);
    background: hsla(var(--white-color-hsl), 0.07);
    color: hsla(var(--white-color-hsl), 0.82);
  }
  .section-recent { --chip: var(--completed-color); }
  .section-seadex { --chip: var(--current-color); }
  .section-fansub { --chip: var(--quattuordenary-color); }
  .section-disc { --chip: var(--planning-color); }
  .section-ripper { --chip: var(--notify-color); }
  .mirror-btn {
    --ui-btn-height: 2.6rem;
    --ui-btn-px: 1rem;
    --ui-btn-font-size: 1.15rem;
  }
  /* Size, seeders and age stay on one line; the chips wrap beside them instead (owner 2026-11-01: the age fell to a second line). */
  .primary-metadata {
    flex-shrink: 0;
    flex-wrap: nowrap !important;
    font-variant-numeric: tabular-nums;
  }
  .secondary-metadata {
    min-width: 0;
    padding-left: 1rem;
  }
  /* A narrow row (a 320-pixel window: 217 px for it; his answer of 21 Nov 19:42, R488): no text is cut and none wraps. The pack's
     words ("Only episode 3 is downloaded:") take a line of their own above size, seeders and age, which stay on one line, and the
     chips go below them instead of beside; in the narrowest rows the spaces around the dots and inside the seeder badge are
     smaller. */
  .card-column { container-type: inline-size; }
  @container (max-width: 400px) {
    .metadata-container { flex-direction: column; }
    .primary-metadata { flex-wrap: wrap !important; max-width: 100%; }
    .secondary-metadata { max-width: 100%; margin-left: 0 !important; justify-content: flex-start !important; padding-left: 0; }
    .pack-only { display: contents !important; }
    .pack-words { flex-basis: 100%; }
  }
  @container (max-width: 250px) {
    .primary-metadata { gap: 0.2rem; }
    .meta-dot { margin: 0 -0.2rem; }
    .seeders-pill { padding: 0.15rem 0.3rem; }
  }
  .kind-fansub { --chip: var(--quattuordenary-color); }
  .seed-dead {
    color: var(--danger-ink);
    background: hsla(var(--danger-fill-hsl), 0.14);
  }
  .seed-low {
    color: var(--warning-color);
    background: hsla(var(--warning-color-hsl), 0.14);
  }
  .seed-ok {
    color: hsla(var(--white-color-hsl), 0.85);
    background: hsla(var(--white-color-hsl), 0.07);
  }
  .seed-good {
    color: var(--completed-color);
    background: hsla(var(--completed-hsl), 0.14);
  }
  @supports (color: color-mix(in srgb, red, blue)) {
    .seed-dead {
      color: color-mix(in srgb, var(--dropped-color) 65%, hsl(var(--white-color-hsl)));
      background: color-mix(in srgb, var(--dropped-color) 13%, hsla(var(--white-color-hsl), 0.04));
    }
    .seed-low {
      color: color-mix(in srgb, var(--warning-color) 65%, hsl(var(--white-color-hsl)));
      background: color-mix(in srgb, var(--warning-color) 13%, hsla(var(--white-color-hsl), 0.04));
    }
    .seed-good {
      color: color-mix(in srgb, var(--completed-color) 65%, hsl(var(--white-color-hsl)));
      background: color-mix(in srgb, var(--completed-color) 13%, hsla(var(--white-color-hsl), 0.04));
    }
  }
  .image-border {
    border-radius: var(--media-radius, 0px);
  }
  .error-overlay {
    border-radius: var(--base-border-radius, 0.4rem);
    background: repeating-linear-gradient(-45deg, hsla(var(--danger-fill-hsl), 0.14), hsla(var(--danger-fill-hsl), 0.14) .5rem, transparent .5rem, transparent 1.25rem) !important;
  }
  .error-card {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .countdown-chip {
    display: inline-flex;
    align-items: center;
    padding: 0.2rem 0.65rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--white-color-hsl), 0.14);
    color: hsl(var(--white-color-hsl));
    font-size: 1.2rem;
    font-weight: 600;
    line-height: 1.2;
    font-variant-numeric: tabular-nums;
  }
  .countdown-outline {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    z-index: 4;
    overflow: visible;
  }
  .countdown-track {
    fill: none;
    stroke: hsla(var(--white-color-hsl), 0.14);
    stroke-width: 2;
  }
  .countdown-progress {
    fill: none;
    stroke: hsla(var(--white-color-hsl), 0.92);
    stroke-width: 2;
    stroke-linecap: round;
    stroke-dasharray: 100;
    stroke-dashoffset: 100;
    animation-name: countdownBorderFill;
    animation-timing-function: linear;
    animation-fill-mode: forwards;
  }
  @keyframes countdownBorderFill {
    from {
      stroke-dashoffset: 100;
    }
    to {
      stroke-dashoffset: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .countdown-progress {
      animation: none;
      stroke-dashoffset: 0;
    }
  }

  /* Behavior for narrow screens (mobile & WebView < 105 fallback) */
  @media (max-width: 575px) {
    .metadata-container {
      flex-direction: column !important;
    }
    .primary-metadata {
      flex-wrap: wrap !important;
      max-width: 100%;
    }
    .secondary-metadata {
      max-width: 100%;
      margin-left: 0 !important;
      justify-content: flex-start !important;
      padding-left: 0;
    }
    .pack-only { display: contents !important; }
    .pack-words { flex-basis: 100%; }
  }
  .card-info-btn {
    border: 0;
    padding: 0;
    background: transparent;
    color: inherit;
    cursor: pointer;
    flex-shrink: 0;
    border-radius: var(--base-border-radius, 0.4rem);
  }
  .batch-badge {
    gap: 0.4rem;
    padding: 0.3rem 0.65rem;
    background: hsla(var(--white-color-hsl), 0.1);
    color: hsla(var(--white-color-hsl), 0.88);
    font-size: 1.15rem;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
  }
  @media (hover: hover) {
    .batch-badge:hover {
      background: var(--gray-color-light);
      color: hsl(var(--white-color-hsl));
    }
  }
  :global(:root.phone) .batch-badge {
    font-size: 11px;
    padding: 4px 7px;
  }
  .group-name-wrap {
    min-width: 0;
    overflow: hidden;
  }
  :global(:root.phone) .card {
    padding: 12px !important;
  }
  :global(:root.phone) .card-column {
    padding-left: 0 !important;
    min-height: 0 !important;
    gap: 2px;
  }
  :global(:root.phone) .group-name-wrap {
    font-size: 17px !important;
  }
  :global(:root.phone) .seeders-pill {
    font-size: 11.5px;
    padding: 3px 6px;
  }
  :global(:root.phone) .chip {
    font-size: 11px;
    padding: 4px 7px !important;
  }
  :global(:root.phone) .raw-row {
    min-height: 40px;
  }
  :global(:root.phone) .mirror-btn {
    --ui-btn-height: var(--phone-touch-min, 36px);
    --ui-btn-px: 10px;
  }
  :global(:root.phone) .card-info-btn {
    position: relative;
  }
  :global(:root.phone) .card-info-btn::after {
    content: '';
    position: absolute;
    top: 50%;
    left: 50%;
    min-width: 36px;
    min-height: 36px;
    transform: translate(-50%, -50%);
  }
  :global(:root.phone) .seed-button {
    position: relative;
  }
  :global(:root.phone) .seed-button::after {
    content: '';
    position: absolute;
    top: -8px;
    right: -4px;
    bottom: -8px;
    left: -4px;
  }
  :global(.menu-layer.phone-action-layer) {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 100020;
    display: flex;
    align-items: flex-end;
    justify-content: center;
  }
  :global(.menu-layer.phone-action-layer .card-menu.phone-action-sheet) {
    position: relative;
    left: auto !important;
    top: auto !important;
    width: 100%;
    max-width: 520px;
    border-radius: 14px 14px 0 0;
    padding: 8px 8px calc(8px + max(var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px)));
  }
  :global(.menu-layer.phone-action-layer .card-menu-item) {
    min-height: 44px;
    font-size: 14px;
  }
  /* An index count over a day old, with no live check since (its age is the hover). */
  .seed-old {
    opacity: 0.55;
  }
  .remote-source-icon {
    color: var(--current-color);
  }
  .cast-btn {
    position: relative;
    flex-shrink: 0;
    --ui-btn-height: 3.4rem;
  }
  .cast-btn.is-armed {
    background: var(--surface-hover);
    color: var(--ink-strong);
  }
  :global(:root.phone) .cast-btn {
    --ui-btn-height: var(--phone-touch-min, 36px);
  }
  :global(:root.phone) .cast-btn::after { content: ''; position: absolute; top: -4px; right: -4px; bottom: -4px; left: -4px; }
</style>