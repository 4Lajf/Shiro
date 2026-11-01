<script context='module'>
  import TorrentButton from '@/components/TorrentButton.svelte'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import { click } from '@/modules/lib/click.js'
  import { fastPrettyBytes, since, matchPhrase, createListener } from '@/modules/util.js'
  import { getEpisodeMetadataForMedia, getKitsuMappings } from '@/modules/anime/anime.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import { malDubs } from '@/modules/anime/animedubs.js'
  import { settings } from '@/modules/settings.js'
  import { Database, BadgeCheck, HardDrive, FileQuestion, AlertCircle, TriangleAlert, Award } from 'lucide-svelte'
  import { seederTier } from '@/modules/seasonal/grab/rankCandidates.js'
  import { formatScoreBreakdown, sortEngineFromSettings } from '@/modules/seasonal/grab/sortEngine.js'
  import { isWeakReleaseGroup } from '@/modules/anime/anitomyGroup.js'
  import { stripLanguageCodeBrackets } from '@/modules/anime/releaseTitleClean.js'
  import { detectStreamingService } from '@/modules/seasonal/grab/releaseQuality.js'
  import { isFansubGroup } from '@/modules/seasonal/grab/fansubTier.js'
  import { ladderSectionLabel, packEpisodeSize, scrapeableHash, modalPackSpan, releasePageUrl, pendingSectionNote } from '@/modules/seasonal/grab/modalView.js'

  const { reactive, init } = createListener(['torrent-button', 'torrent-safe-area'])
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

    for (const key of Object.keys(termMapping)) {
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
    sanitized.forEach(term => removeTerm(term.key))

    // Clean file name...
    simpleName = simpleName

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
  export let findLinks = null

  /** @type {((r: any) => Promise<void>) | null} Scrape this one release's seeders (badge click). */
  export let scrapeRow = null

  /** Per-card, so one row's lookup does not disable every other row's button. */
  let finding = false
  let checkingSeeders = false
  $: canScrape = typeof scrapeRow === 'function' && !!scrapeableHash(result)
  async function onSeederBadge () {
    if (!canScrape || checkingSeeders) return
    checkingSeeders = true
    try { await scrapeRow(result) } finally { checkingSeeders = false }
  }

  // The ladder section that placed this row (owner C10: "badges per section with colours").
  $: sectionLabel = type === 'error' ? '' : ladderSectionLabel(result?.ladderSection)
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
    if (!cardHovered) return
    syncScorePeek(e)
  }

  // Right-click menu. Portaled to <body>: the card scales on hover, and a transformed ancestor breaks position: fixed.
  let menuOpen = false
  let menuX = 0
  let menuY = 0
  /** @type {HTMLElement | null} */
  let menuEl = null
  $: hasTorrent = result?.kind !== 'nzb' && !!result?.link
  $: hasNzb = result?.kind === 'nzb' || !!result?.nzbUrl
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
    if (typeof queue === 'function') queue(result)
    else play(result)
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
        <button type='button' class='route-menu-item' role='menuitem' on:click={() => fromMenu(() => queue?.(result, 'torrent'))}>
          <span class='flex-grow-1'>Download as torrent</span>
          {#if defaultRoute === 'torrent' && hasNzb}<span class='route-default'>default</span>{/if}
        </button>
      {/if}
      {#if hasNzb}
        <button type='button' class='route-menu-item' role='menuitem' disabled={!usenetReady} title={usenetReady ? 'Straight from your Usenet provider — no seeders needed' : 'Set up Usenet first: Settings → Seasonal → Usenet'} on:click={() => fromMenu(() => queue?.(result, 'nzb'))}>
          <span class='flex-grow-1'>Download over Usenet (NZB)</span>
          {#if !usenetReady}<span class='route-default'>not set up</span>{:else if defaultRoute === 'nzb' && hasTorrent}<span class='route-default'>default</span>{/if}
        </button>
      {/if}
      {#if hasTorrent}
        <button type='button' class='route-menu-item' role='menuitem' on:click={() => fromMenu(() => play(result))}>Stream now</button>
      {/if}
      <div class='route-menu-sep' />
      {#if result.toshoUrl || result.mirrors?.length || pageUrl}
        <button type='button' class='route-menu-item' role='menuitem' on:click={() => fromMenu(() => openMirrors?.(result))}>Other links…</button>
      {/if}
      {#if hasTorrent}
        <button type='button' class='route-menu-item' role='menuitem' on:click={() => fromMenu(() => copyToClipboard(result.link, 'magnet URL'))}>Copy magnet link</button>
      {/if}
    </div>
  </div>
{/if}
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
  title={type === 'error' ? `${result.source?.name || 'Unknown Source'}: ${result.title}` : (scorePeek ? undefined : result.parseObject?.file_name)}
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
  <button type='button' tabindex='-1' class='position-absolute torrent-safe-area top-0 right-0 h-full w-50 bg-transparent border-0 shadow-none not-reactive z-1' class:d-none={type === 'error'} use:click={() => {}}/>
  <div class='d-flex pl-10 flex-column justify-content-between w-full h-auto position-relative' style='min-height: {scorePeek ? "13.5rem" : "10rem"}; min-width: 0;'>
    <div class='d-flex w-full align-items-center'>
      {#if type === 'error'}
        <div class='d-flex align-items-center justify-content-center mr-10 z-1' class:text-warning-dim={errorType === 'warning'} class:text-danger-dim={errorType === 'error'} title='Extension Error'>
          <svelte:component this={errorType === 'warning' ? AlertCircle : TriangleAlert} size='2.5rem' />
        </div>
      {:else if result.seadex}
        <div class='d-flex align-items-center justify-content-center mr-10 z-1 seadex-mark' title={result.seadexBest ? 'Curated Best' : 'Curated Alt'}>
          <Award size='2.5rem' />
        </div>
      {:else if result.trusted}
        <div class='d-flex align-items-center justify-content-center mr-10 text-success-light z-1' title='Trusted Release'>
          <BadgeCheck size='2.5rem' />
        </div>
      {/if}
      <div class='font-size-22 font-weight-bold text-nowrap d-flex align-items-center' class:text-warning-dim={errorType === 'warning'} class:text-danger-dim={errorType === 'error'}>
        {#if type === 'error'}
          {result.source?.name || 'Unknown Source'}
        {:else}
          {isWeakReleaseGroup(result.parseObject?.release_group, result.title || result.parseObject?.file_name) ? 'No Group' : result.parseObject.release_group}
        {/if}
        <!-- The group taken last time for this show. The list is ranked by quality and
             seeders, so last week's group can land anywhere in it; without a marker the
             user has to read release names every episode to stay consistent. -->
        {#if result.fromExtended}
          <span class='new-badge ml-10' title='Found by the extended search'>NEW</span>
        {/if}
        {#if preferredHit}
          {#if groupPref.source === 'override'}
            <span class='last-used-badge ml-10' title='Preferred group for this show, set in Fix the search'>PINNED</span>
          {:else}
            <span class='last-used-badge ml-10' title='You used this group for episode {groupPref.episode ?? "?"}'>LAST USED</span>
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
          {#if result.toshoUrl || result.mirrors?.length || pageUrl}
            <button
              type='button'
              class='torrent-button rounded px-10 py-5 text-nowrap font-weight-bold d-flex align-items-center chip action-btn mirror-btn'
              title='Other download links for this release: its nyaa / Anime Tosho page and any mirrors found'
              on:click|stopPropagation={() => openMirrors?.(result)}
            >
              LINKS
            </button>
          {:else if findLinks}
            <!-- Nothing was found for this row automatically — the enrichment pass is
                 bounded, and AnimeTosho's search caps at 75 rows, so a release it holds
                 can easily be absent from both. This asks about this one release directly. -->
            <button
              type='button'
              class='torrent-button rounded px-10 py-5 text-nowrap font-weight-bold d-flex align-items-center chip action-btn find-btn'
              title='Look this release up on AnimeTosho for direct download links'
              disabled={finding}
              on:click|stopPropagation={async () => { finding = true; try { await findLinks(result) } finally { finding = false } }}
            >
              {finding ? 'CHECKING…' : 'FIND LINKS'}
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
          <span class='overflow-hidden text-truncate' title={scorePeek ? undefined : result.title}>{fileName}</span>
        {/await}
        <span class='ml-auto mr-5 w-30 h-10 flex-shrink-0'/>
        <TorrentButton class='position-absolute btn btn-square shadow-none bg-transparent bd-highlight h-40 w-40 right-0 mr--8 z-1' action='watch' onWatch={() => play(result)} hash={result.hash} torrentID={result.link} search={{ media, episode: (media?.format !== 'MOVIE' && result.type !== 'batch') && episode }} size={'2.5rem'} strokeWidth={'2.3'}/>
      {/if}
    </div>
    {#if type !== 'error'}
      <!-- z-1: above the card's border overlay, so the seeder badge takes its click and the chips show their tooltips. -->
      <div class='metadata-container d-flex w-full align-items-start text-dark font-size-14 position-relative z-1' style='line-height: 1;'>
        <div class='primary-metadata py-5 d-flex flex-row align-items-center flex-wrap gap-5'>
          <div class='text-light d-flex align-items-center text-nowrap'>{fastPrettyBytes(result.size)}</div>
          <!-- A pack's cost is what the wanted episode's files weigh, not the whole torrent
               (owner C9). `~` marks the estimate: total over the episodes it covers. -->
          {#if packSize}
            {#if packSize.perEpisode}
              <div class='text-light d-flex align-items-center text-nowrap pack-size' title='Size per episode{packSize.estimate ? " (estimated from the pack total)" : ""}'>&nbsp;({packSize.estimate ? '~' : ''}{fastPrettyBytes(packSize.perEpisode)}/ep)</div>
            {/if}
            {#if packSize.onlyEpisode != null}
              <div class='only-episode d-flex align-items-center text-nowrap ml-5' title='Only this episode is downloaded out of the pack'>downloads only ep {packSize.onlyEpisode}</div>
            {/if}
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
              title={canScrape ? 'Ask the trackers how many seeders this has' : (seedInfo.label || (seeds == null ? 'Seeders unknown' : `${seeds} seeders`))}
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
          <div class='text-light d-flex align-items-center text-nowrap'>{since(new Date(result.date))}</div>
        </div>
        <div class='secondary-metadata d-flex flex-wrap ml-auto justify-content-end gap-5'>
          <!-- Why the row is only possibly this episode ("Possibly inaccurate"), as a chip in the row like every other label;
               the longer reason is its tooltip (owner 2026-11-01: uniform spacing, no separate line above the card). -->
          {#if reason?.badge}
            <div class='rounded px-10 py-5 text-nowrap font-weight-bold d-flex align-items-center chip reason-chip' title={reason.why || reason.badge}>{reason.badge}</div>
          {/if}
          {#if pendingSectionNote(result)}
            <div class='rounded px-10 py-5 text-nowrap font-weight-bold d-flex align-items-center chip pending-chip' title='This release stays here until the next search'>{pendingSectionNote(result)}</div>
          {/if}
          {#if sectionLabel}
            <div class='rounded px-10 py-5 text-nowrap font-weight-bold d-flex align-items-center chip section-chip section-{result.ladderSection}' title='Why this release is placed here'>
              {sectionLabel}
            </div>
          {/if}
          {#if isFansub}
            <div class='rounded px-10 py-5 text-nowrap font-weight-bold d-flex align-items-center chip kind-chip kind-fansub' title='{groupName} is on the fansub list (fansubdb archive)'>Fansub</div>
          {/if}
          {#if result.seadex}
            <div
              class='rounded px-10 py-5 text-nowrap font-weight-bold d-flex align-items-center chip seadex-badge'
              class:seadex-badge-best={result.seadexBest}
              title={result.seadexBest ? 'Curated Best' : 'Curated Alt'}
            >
              {result.seadexBest ? 'Curated Best' : 'Curated Alt'}
            </div>
          {/if}
          <!-- Curated and Best Release are separate badges and both sit at the head of the
               list: SeaDex rows lead, the top non-curated row follows.

               No `!result.seadex` guard here. `judgeModalResults` establishes the invariant
               by never crowning a curated row, and `crownBestRelease` re-asserts it after
               the component re-sorts — so a curated row cannot arrive carrying
               `type: 'best'`. Re-adding the guard here would only hide a break in that
               invariant rather than fix it. -->
          <!-- The card's own type, which the list sets on the row autoplay would take — so the
               badge sits in the row's ladder position rather than on a separate first card. -->
          {#if type === 'best'}
            <div class='rounded px-10 py-5 text-nowrap font-weight-bold d-flex align-items-center chip' style='--chip: var(--success-color-light)'>
              Best Release
            </div>
          {/if}
          <!-- "Remake" is Nyaa's word for its uploader-declared flag, and it means nothing
               outside Nyaa: a person reading the list takes it for a remake of the *show*.
               What the flag actually says is that this is someone's re-encode of another
               group's release. The field name stays `remake` — it is Nyaa's — but every
               surface that shows it says re-encode. -->
          {#if result.remake}
            <div class='rounded px-10 py-5 text-nowrap font-weight-bold d-flex align-items-center chip' style='--chip: var(--danger-color)'>
              re-encode
            </div>
          {/if}
          <!-- A BDMV / ISO / BD50 dump is still listed — the modal shows everything that
               matched — but it is not a playable episode encode, and AutoGrab will not take
               it. The badge is the only signal that distinguishes it from a Blu-ray *encode*
               of the same show, which also says "BD" in the title. -->
          {#if result.rawDisc}
            <div
              class='rounded px-10 py-5 text-nowrap font-weight-bold d-flex align-items-center chip'
              style='--chip: var(--warning-color)'
              title='Whole-disc image (BDMV / ISO / BD50) — not a playable episode encode. AutoGrab will not take this.'
            >
              raw disc
            </div>
          {/if}
          {#await sanitiseTerms({ media, episode }, result.parseObject) then termObjects}
            {@const terms = termObjects?.map(term => term.term).filter((term, index, self) => index === self.findLastIndex(_term => _term.text === term.text))}
            {#each terms as term}
              <!-- Colour-coded by kind (owner C10): resolution and service green, codec and
                   bit depth blue, audio and source orange, web source purple. -->
              <div class='rounded px-10 py-5 text-nowrap font-weight-bold d-flex align-items-center chip' style='--chip: {term.color || "#fff"}'>
                {term.text}
              </div>
            {/each}
          {/await}
        </div>
      </div>
    {/if}
  </div>
  <div bind:this={card} class='position-absolute rounded-3 bd-highlight opacity-transition-hack' class:border-best={type === 'best'} class:border-magnet={type === 'magnet'} class:border-warning-dim={errorType === 'warning'} class:border-danger-dim={errorType === 'error'} />
</div>

<style>
  /* Reads as a hint, not a recommendation — the ranking still decides order. */
  /* Blue, distinct from the green LAST USED badge — they can appear together. */
  .new-badge {
    font-size: 1.05rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    padding: 0.1rem 0.5rem;
    border-radius: 0.35rem;
    background: hsla(210, 85%, 55%, 0.9);
    color: #0d0d0d;
    white-space: nowrap;
  }

  .last-used-badge {
    font-size: 1.05rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    padding: 0.1rem 0.5rem;
    border-radius: 0.35rem;
    background: hsla(145, 60%, 40%, 0.9);
    color: #0d0d0d;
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
    border-radius: 0.35rem;
    background: rgba(18, 20, 26, 0.97);
    border: 1px solid rgba(255, 255, 255, 0.16);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5);
    color: rgba(255, 255, 255, 0.9);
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
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    white-space: nowrap;
    vertical-align: baseline;
  }
  .score-peek-total {
    border-top: 1px solid rgba(255, 255, 255, 0.16);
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
  .border-best {
    border: .1rem solid var(--tertiary-color);
  }
  .border-magnet {
    border: .1rem solid var(--quaternary-color);
  }
  .seadex-mark {
    color: var(--primary-color-light, #3db4f2);
  }
  .seadex-badge { --chip: var(--primary-color-light, #3db4f2); }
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
  .only-episode {
    font-size: 1.1rem;
    font-weight: 700;
    padding: 0.1rem 0.45rem;
    border-radius: 0.35rem;
    color: #93c5fd;
    background: rgba(96, 165, 250, 0.16);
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
  .section-recent { --chip: #4ade80; }
  .section-seadex { --chip: #3db4f2; }
  .section-fansub { --chip: #f472b6; }
  .section-disc { --chip: #fb923c; }
  .section-ripper { --chip: #a78bfa; }
  .pending-chip { --chip: #9ca3af; font-weight: 600 !important; }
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
  .reason-chip { --chip: hsl(35, 90%, 60%); }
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
    color: #ff8a9a;
    background: rgba(229, 32, 76, 0.22);
  }
  .seed-low {
    color: #ffc107;
    background: rgba(245, 180, 72, 0.2);
  }
  .seed-ok {
    color: rgba(255, 255, 255, 0.85);
    background: rgba(255, 255, 255, 0.06);
  }
  .seed-good {
    color: #9be7b8;
    background: rgba(76, 175, 122, 0.18);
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