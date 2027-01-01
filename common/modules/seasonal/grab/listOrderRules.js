/**
 * Pure client-side ordering, filtering, and download-choice rules over a server-published `.list.json` file (p4-4-14).
 *
 * Owner 2026-11-12: "do re-ordering on the client". The server judges every candidate once per episode and publishes ONE
 * complete `.list.json` file containing every release, its parsed/judged facts, tracker/listing metadata, and stored file
 * proofs. Here the app performs 100% pure local ordering, sectioning, card-label updates, and AutoGrab picking for the
 * viewer's settings — ZERO searching, ZERO remote lookups, ZERO file-list fetching (Red Line 6).
 */
import { foldGroup, foldGroupFamily, groupsMatch } from './groupFold.js'
import { detectResolution, detectStreamingService } from './releaseQuality.js'
import { sizeBand, bytesPerEpisode, SIZE_BAND_NAMES } from './releaseFacts.js'
import { lineContinuityRank } from './releaseLine.js'
import { classifyNsfwMode } from './nsfwHosts.js'
import { isAdultRow } from './sukebei.js'
import { unmeasuredProven, applySeederCheck, modalPackSpan, ladderSectionLabel } from './modalView.js'
import { seederTier } from './seedTier.js'
import { downloadRowsForResolution } from './orderedList.js'
import { findDangerousTorrentFiles } from '../../torrentSafety.js'
import { HEX40 } from '../../lib/hash.js'
import { resolveReleaseGroup } from '../../anime/anitomyGroup.js'
import { cleanReleaseBadgeText } from './possiblyInaccurate.js'

const MIN_ROWS_AT_RESOLUTION = 3
const WEAK_SWARM_MAX_SEEDERS = 3
const VARIETY_TOP_N = 20
const BD_LEAD_SLOTS = 2
const FANSUB_SLOTS = 3
const KEPT_RIPPER_PLACES = Object.freeze({
  simulcast: ['subsplease'],
  languages: ['erairaws'],
  small: ['asw', 'ember']
})

/** A copy's own name saying it was upscaled or AI-processed (mirrors server hdSource.js NAMED_UPSCALE). */
const NAMED_UPSCALE = /up-?scal|(?:^|[^A-Za-z])AI[ ._-]?(?:enhanc|remaster|restor)|waifu2x|\bTopaz (?:AI|Video|Gigapixel)|ESRGAN|anime4k/i
const VIDEO_FILE_NAME = /\.(?:mkv|mp4|m4v|avi|mov|webm|wmv|ogm|ogv|rmvb|flv|m2ts|mts|ts)$/i
const UNCENSORED_RX = /(?:^|[^a-z])(?:uncensored|uncen|uncut[\s._-]?uncensored)(?![a-z])|無修正/i
const CENSORED_RX = /(?:^|[^a-z])(?<!un)censored(?![a-z])/i
const HARDSUB_RX = /(?:^|[^a-z])(?:hard[\s._-]?sub(?:bed|s)?|hardcoded|burn(?:ed|t)[\s._-]?in)(?![a-z])|內嵌|内嵌|(?:^|[^a-z])(?:baha|bilibili(?![\s._-]*global)|youtube|muse(?:[\s._-]?asia)?(?![\s._-]*subs?\b)|ani-?one(?:[\s._-]?asia)?)(?![a-z])/i
const SOFTSUB_RX = /(?:^|[^a-z])(?:soft[\s._-]?sub(?:bed|s)?|(?:without|no|non)[\s._-]?hard[\s._-]?sub(?:bed|s)?)(?![a-z])/i
const DUAL_AUDIO_RX = /\b(?:DUAL[\s._-]?AUDIO|MULTI[\s._-]?AUDIO|DUAL[\s._-]?TRACK|ENG[\s._-]?JAP|JAP[\s._-]?ENG|JPN[\s._-]?ENG|ENG[\s._-]?JPN|EN[\s._-]?JP|JP[\s._-]?EN)\b/i
const ENGLISH_DUB_RX = /\b(?:ENGLISH[\s._-]?DUB(?:BED)?|ENG[\s._-]?DUB(?:BED)?|DUB(?:BED)?|ENGLISH[\s._-]?AUDIO)\b/i
const MULTI_SUB_RX = /\b(?:MULTI[\s._-]?SUBS?|MULTISUB|MULTIPLE[\s._-]?SUBTITLES?|M[\s._-]?SUBS?)\b/i

/**
 * How a release name states each subtitle language of the setting (settingsOptions.js SUBTITLE_LANGUAGE_OPTIONS, same codes). `words`
 * name nothing else and count wherever they stand; `names` and `codes` are also words of titles ("Dan Da Dan", "The French
 * Connection"), so they count only as a tag (`statesLanguage`). Japanese has none: "JPN" on a release is its sound.
 */
const LANGUAGE_TAGS = Object.freeze({
  eng: { names: 'english', codes: 'eng' },
  por: { words: /(?<![\p{L}\p{N}])(?:pt[\s._-]?br|brazilian[\s._-]+portuguese|legendado|portugu[eê]s)(?![\p{L}\p{N}])/iu, names: 'portuguese', codes: 'por' },
  spa: { words: /(?<![\p{L}\p{N}])(?:es[_-]es|castellano|(?:european|castilian)[\s._-]+spanish)(?![\p{L}\p{N}])/iu, names: 'spanish|espa[nñ]ol', codes: 'spa|esp' },
  lat: { words: /(?<![\p{L}\p{N}])(?:es[_-]la|es[_-]419|espa[nñ]ol[\s._-]+latino|latam|latin[\s._-]?(?:american?|spanish))(?![\p{L}\p{N}])/iu, names: 'latino', codes: 'lat' },
  ger: { words: /(?<![\p{L}\p{N}])deutsch(?![\p{L}\p{N}])/iu, names: 'german', codes: 'ger|deu' },
  fre: { words: /(?<![\p{L}\p{N}])(?:(?:sub[\s._-]?|vost)fr|fran[cç]ais)(?![\p{L}\p{N}])/iu, names: 'french', codes: 'fre|fra' },
  ita: { words: /(?<![\p{L}\p{N}])italiano(?![\p{L}\p{N}])/iu, names: 'italian', codes: 'ita' },
  rus: { names: 'russian', codes: 'rus' },
  ara: { names: 'arabic', codes: 'ara' },
  pol: { words: /(?<![\p{L}\p{N}])(?:napisy|plsub)(?![\p{L}\p{N}])/iu, names: 'polish', codes: 'pol' },
  chi: { words: /(?<![\p{L}\p{N}])(?:chs|cht|big5)(?![\p{L}\p{N}])|[简簡繁](?:[体體中日英]|[简簡繁]|[内內])|中文?字幕?|[[(【][^\])】]*[简簡繁]/iu, names: 'chinese', codes: 'chi' },
  kor: { names: 'korean', codes: 'kor' },
  idn: { names: 'indonesian', codes: 'ind|idn|indo' },
  dut: { names: 'dutch', codes: 'dut|nld' },
  cze: { names: 'czech', codes: 'cze|ces' },
  hun: { words: /(?<![\p{L}\p{N}])felirat(?![\p{L}\p{N}])/iu, names: 'hungarian', codes: 'hun' },
  rum: { names: 'romanian', codes: 'rum|ron' },
  swe: { names: 'swedish', codes: 'swe' },
  nor: { names: 'norwegian', codes: 'nor' },
  dan: { names: 'danish', codes: 'dan' },
  fin: { names: 'finnish', codes: 'fin' },
  gre: { names: 'greek', codes: 'gre|ell' },
  slo: { names: 'slovak', codes: 'slo|slk' }
})
const wordRx = (words) => new RegExp(`^(?:${words})$`, 'i')
/** @type {Record<string, { code: RegExp, name: RegExp }>} */
const LANGUAGE_WORDS = Object.fromEntries(Object.entries(LANGUAGE_TAGS).map(([code, tags]) => [code, { code: wordRx(tags.codes), name: wordRx(tags.names) }]))
const ANY_CODE = wordRx([...Object.values(LANGUAGE_TAGS).map((tags) => tags.codes), 'jpn|jap'].join('|'))
const ANY_NAME = wordRx([...Object.values(LANGUAGE_TAGS).map((tags) => tags.names), 'japanese'].join('|'))
const isLanguageWord = (word) => ANY_CODE.test(word) || ANY_NAME.test(word)
const SUB_WORD = /^(?:(?:soft|hard|fan)?subs?|(?:soft|hard|fan)?subbed|subtitles?|(?:fan)?dubs?|(?:fan)?dubbed)$/i
/** What stands in front of a language: "Sub Ita", "Audio Latino", "Dual Por". */
const BEFORE_LANGUAGE = /^(?:audio|dual|multi)$/i
/** What stands behind one: "German DL", "Italian AAC", "German EAC3D" (that sound twice), "German AnimeDL". */
const BEHIND_LANGUAGE = /^(?:audio|dual|multi|(?:anime)?(?:dl|ml)|(?:aac|e?ac3|ddp?|dts(?:hd)?|flac|opus)\d?d?)$/i
/** What else is said of a language in brackets: "Brazilian Portuguese", "Italian Version". */
const ABOUT_LANGUAGE = /^(?:brazilian|european|iberian|canadian|simplified|traditional|version|ver|translation|translated|text|tracks?|tv|broadcast|official|uncensored|netflix|crunchyroll|with|and)$/i
const YEAR = /^(?:19|20)\d{2}$/
/** The picture or its coding: from here on a name is tags alone. */
const PICTURE_WORD = /^(?:\d{3,4}[pi]|4k|uhd|bluray|bd(?:rip|remux)?|remux|web(?:dl|rip)|hdtv|dvd(?:rip)?|[xh]26[45]|hevc|avc|av1)$/i
const OTHER_TAG = /^(?:web|blu|ray|rip|cr|nf|amzn|dsnp|hdr|v?\d+|\d+bits?|[xh])$/i
const isTagWord = (word) => [SUB_WORD, BEFORE_LANGUAGE, BEHIND_LANGUAGE, ABOUT_LANGUAGE, PICTURE_WORD, OTHER_TAG].some((rx) => rx.test(word)) || isLanguageWord(word)
/** "The Italian", "La Fin": a title's. */
const ARTICLE = /^(?:the|an?|der|die|das|dem|den|des|eine?|le|la|les|une?|du|el|los|las|il|lo|gli|uma?|o)$/i
/** In front of a title's last word as well: "Hides Her Feelings in Russian Dub". @param {string} word */
const isTitlesOwn = (word) => ARTICLE.test(word) || /^in$/i.test(word)
/** The group behind a scene name's last tag ("x264-GRP"). */
const GROUP_END = /((?:[xh][ .]?26[45]|hevc|avc|av1|aac|flac))-[^\s.\-[\]()]+(?=(?:\.\w{2,4})?\s*$)/i
/** Where a release name stops being its title: the first season or episode, year or picture height. */
const TITLE_END = /(?<![\p{L}\p{N}])S\d{1,2}(?:E\d+)?(?![\p{L}])|(?<![\p{L}\p{N}])\d{1,2}x\d{2,3}(?![\p{L}\p{N}])|\s[-–]\s+\d{1,4}(?:v\d)?(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])E(?:P(?:isode)?)?[\s._-]*\d{1,4}(?![\p{L}\p{N}])|\[\d{1,4}(?:v\d)?\]|(?<![\p{L}\p{N}])(?:(?:19|20)\d{2}|\d{3,4}[pi])(?![\p{L}\p{N}])/iu

const NO_GROUP_SET = new Set(['', 'no group', 'nogroup', 'anonymous', 'unknown', 'none', 'n/a'])

/**
 * Whether the viewer's preferences include show-level title/numbering overrides that change which candidates are searched or
 * how episodes are mapped (the server's `.list.json` is built without per-show search overrides, so those fall back to `/rank`).
 * @param {Record<string, any> | null | undefined} prefs
 */
export function hasSearchOverrides (prefs) {
  const show = prefs?.show
  if (!show || typeof show !== 'object') return false
  if (Array.isArray(show.titleOverrides) && show.titleOverrides.length > 0) return true
  if (typeof show.episodeNumbering === 'string' && show.episodeNumbering && show.episodeNumbering !== 'seasonal') return true
  if (Number.isSafeInteger(show.episodeOffset) && show.episodeOffset !== 0) return true
  return false
}

const normJson = (o) => JSON.stringify(
  Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v !== undefined)),
  (_k, x) => (x && typeof x === 'object' && !Array.isArray(x)
    ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b)))
    : x)
)

const hashOf = (r) => {
  const h = String(r?.hash || r?.infoHash || r?.btih || '').toLowerCase()
  return HEX40.test(h) ? h : ''
}

const groupOf = (r) => {
  const j = r?.judged
  const raw = String(r?.group || r?.groupName || r?.releaseGroup || j?.parseObject?.release_group || r?.parseObject?.release_group || '').trim()
  const title = String(r?.title || r?.name || '')
  return resolveReleaseGroup(raw, title)
}

const isRawDisc = (title) => {
  const t = String(title || '').trim()
  if (VIDEO_FILE_NAME.test(t)) return false
  const hay = t.toUpperCase()
  if (/(?<![[(][0-9A-F]{4})BD(?:25|50|66|100)\b/.test(hay)) return true
  return /\b(?:BDMV|BDISO|DVDISO|ISO|VIDEO_TS|AVCHD)\b/.test(hay) || /\.ISO\b/.test(hay)
}

const sourceClassOf = (title, parsed) => {
  const hay = [title, parsed?.raw?.video_term, parsed?.video_term].flat().filter(Boolean).join(' ').toUpperCase()
  if (/\b(?:BDREMUX|REMUX)\b/.test(hay)) return 'remux'
  if (/\b(?:BLURAY|BLU-RAY|BD(?:RIP)?)\b/.test(hay)) return 'bd'
  if (/\bWEB-?DL\b/.test(hay)) return 'webdl'
  if (/\bWEBRIP\b/.test(hay)) return 'webrip'
  if (/\bHDTV\b/.test(hay)) return 'hdtv'
  if (/\b(?:DVDRIP|DVD)\b/.test(hay)) return 'dvd'
  return 'web'
}

const codecOf = (title, parsed) => {
  const hay = [title, parsed?.raw?.video_term, parsed?.video_term].flat().filter(Boolean).join(' ').toUpperCase()
  if (/\bAV1\b/.test(hay)) return 'av1'
  if (/\b(?:HEVC|H\.?265|X265|H265)\b/.test(hay)) return 'hevc'
  if (/\b(?:AVC|H\.?264|X264|H264)\b/.test(hay)) return 'avc'
  if (/\b(?:MPEG-?2|XVID|DIVX)\b/.test(hay)) return 'mpeg'
  return 'avc'
}

const is10Bit = (title, parsed) => {
  const hay = [title, parsed?.raw?.video_term, parsed?.video_term].flat().filter(Boolean).join(' ').toUpperCase()
  return /\b(?:10[\s-]?BIT|HI10P?|10BITS|AV1)\b/.test(hay)
}

const audioScoreOf = (title, parsed) => {
  const hay = [title, parsed?.raw?.audio_term, parsed?.audio_term].flat().filter(Boolean).join(' ').toUpperCase()
  if (/\b(?:FLAC|TRUEHD|DTS-?HD|LPCM|PCM|LOSSLESS)\b/.test(hay)) return 15
  if (/\bOPUS\b/.test(hay)) return 12
  if (/\b(?:EAC3|E-AC3|DDP|DD\+)\b/.test(hay)) return 10
  if (/\bAAC\b/.test(hay)) return 6
  if (/\bAC3\b/.test(hay)) return 5
  if (/\bMP3\b/.test(hay)) return 2
  return 6
}

/** The version a release states ("05v2" is 2), 1 when it states none. @param {unknown} title @param {any} [parsed] */
export const releaseVersionOf = (title, parsed) => {
  const fromParsed = Number(parsed?.release_version ?? parsed?.releaseVersion)
  if (Number.isFinite(fromParsed) && fromParsed > 0) return fromParsed
  const m = /(?:^|[\s._-]|S\d{1,2})(?:EP?\.?\s*)?\d{1,4}v([2-9])(?=$|[\s._[\]()-])/i.exec(String(title || ''))
  return m ? Number(m[1]) : 1
}

const isDualAudio = (title) => DUAL_AUDIO_RX.test(String(title || ''))
const isDubOnly = (title) => {
  const t = String(title || '')
  return ENGLISH_DUB_RX.test(t) && !isDualAudio(t) && !/\b(?:JAP|JPN|JAPANESE)\b/i.test(t)
}
const isHardsub = (title) => {
  const t = String(title || '')
  return HARDSUB_RX.test(t) && !SOFTSUB_RX.test(t)
}
const matchesSubtitleLang = (title, lang) => {
  const code = String(lang || '').toLowerCase()
  if (!code || code === 'eng') return false
  const t = String(title || '')
  if (MULTI_SUB_RX.test(t)) return true
  // "Spanish" alone may be either; a Latin American one is not what a viewer of Spain's asked for.
  if (code === 'spa' && !LANGUAGE_TAGS.spa.words.test(t) && statesLanguage(t, 'lat')) return false
  return statesLanguage(t, code) || (code === 'lat' && !LANGUAGE_TAGS.spa.words.test(t) && statesLanguage(t, 'spa'))
}

/** In capitals, as scene names write them too ("iTA", "FiNNiSH"). @param {string} word */
const isCapitals = (word) => word.replace(/i/g, 'I') === word.toUpperCase()

/** The words of a part of a name, "GerSub" and "SubIta" as two, "Hard-Sub" as one. @param {string} text */
const wordsOf = (text) => text.replace(/(?<!\p{L})(soft|hard|fan)[\s._-]+(?=(?:sub|dub)(?:s|bed)?(?!\p{L}))/giu, '$1').split(/[^\p{L}\p{N}]+/u).filter(Boolean).flatMap((word) => {
  const glued = /^((?:sub|dub)s?)(\p{L}{3,})$/iu.exec(word) || /^(\p{L}{3,}?)((?:sub|dub)s?)$/iu.exec(word)
  return glued && glued.slice(1).some(isLanguageWord) ? glued.slice(1) : [word]
})

/**
 * Whether one of these words, which follow the episode or are all tags, states the language: by what stands beside it, or in capitals.
 * @param {string[]} words @param {string} code @param {Set<string>} own the words of the show's title @param {boolean} [isBracket]
 */
function wordsState (words, code, own, isBracket = false) {
  const { code: codeRx, name: nameRx } = LANGUAGE_WORDS[code]
  const pictureAt = words.findIndex((word) => PICTURE_WORD.test(word))
  return words.some((word, i) => {
    const isCode = codeRx.test(word)
    if (!isCode && !nameRx.test(word)) return false
    // ("English and Italian" are two of a kind; a year stands between a language and its tags: "German 2023 DL".)
    const before = words[/^and$/i.test(words[i - 1]) ? i - 2 : i - 1] || ''
    const behind = words[/^and$/i.test(words[i + 1]) || YEAR.test(words[i + 1]) ? i + 2 : i + 1] || ''
    if (ARTICLE.test(before)) return false
    if (SUB_WORD.test(before)) return true
    if (own.has(word.toLowerCase())) return false
    if (isBracket && words.length === 1) return true
    if (isCapitals(word) || BEFORE_LANGUAGE.test(before) || BEHIND_LANGUAGE.test(behind) || (pictureAt >= 0 && pictureAt < i)) return true
    if (SUB_WORD.test(behind) && !isLanguageWord(words[i + 2] || '')) return true // (not "La Fin Sub Ita")
    if (isBracket && !isCode && words.every(isTagWord)) return true
    if (i === 0 && (isBracket || !isCode) && (PICTURE_WORD.test(behind) || /^(?:web|blu)$/i.test(behind))) return true
    // "Ita Jpn": two of a kind, written alike. (Not "Une Belle Fin FRENCH", nor "Ara Ara".)
    return [before, behind].some((other) => (isCode ? ANY_CODE : ANY_NAME).test(other) && other.toLowerCase() !== word.toLowerCase() && isCapitals(other) === isCapitals(word))
  })
}

/**
 * Whether a release name states a language, never read from a word of the show's or the episode's own title. A name or code counts as
 * a tag (`wordsState`): inside brackets (not the group's) or behind the episode, and in front of it only beside "Sub" or "Dub", or last in a film's name.
 * @param {string} title @param {string} code
 */
function statesLanguage (title, code) {
  const tags = LANGUAGE_TAGS[code]
  if (!tags) return false
  if (tags.words?.test(title)) return true
  const rest = title.replace(/^\s*(?:\[[^\]]*\]|【[^】]*】)/, (group) => ' '.repeat(group.length))
  const end = TITLE_END.exec(rest)
  const front = wordsOf((end ? rest.slice(0, end.index) : rest).replace(/[[(][^\])]*[\])]/g, ' '))
  const own = new Set(front.map((word) => word.toLowerCase()))
  const tail = end ? rest.slice(end.index).replace(GROUP_END, '$1') : ''
  // (A bracket before the episode is another name of the show as often as a tag: only one that holds tags alone counts.)
  for (const [bracket, inside] of rest.matchAll(/[[(]([^\])]*)[\])]/g)) {
    const words = wordsOf(inside)
    const isBehind = !end || tail.includes(bracket)
    if ((isBehind || words.every(isTagWord)) && wordsState(words, code, isBehind && words.length === 1 ? new Set() : own, true)) return true
  }
  const { code: codeRx, name: nameRx } = LANGUAGE_WORDS[code]
  const isSaid = front.some((word, i) => i > 0 && ((SUB_WORD.test(front[i - 1]) && (codeRx.test(word) || nameRx.test(word))) ||
    (nameRx.test(word) && !isTitlesOwn(front[i - 1]) && SUB_WORD.test(front[i + 1] || '') && !isLanguageWord(front[i + 2] || ''))))
  // A film's name has nothing between its title and its tags: "Title FRENCH 1080p", "Title German 2019 DL".
  const last = front.at(-1) || ''
  const isFilms = !!end && front.length > 1 && /^(?:\d{4}|\d{3,4}[pi])$/i.test(end[0]) && (codeRx.test(last) || nameRx.test(last)) && !isTitlesOwn(front.at(-2)) &&
    ((isCapitals(last) && front.some((word) => /\p{Ll}{2}/u.test(word))) || (YEAR.test(end[0]) && BEHIND_LANGUAGE.test(wordsOf(tail).filter((word) => !/^anime$/i.test(word))[1] || '')))
  // (A film's title ends at the picture, which is a tag itself: "Movie 1080p Ita".)
  const open = end && !PICTURE_WORD.test(end[0]) ? tail.slice(end[0].length) : tail
  const isPicture = (/** @type {string} */ bracket) => wordsOf(bracket).some((word) => PICTURE_WORD.test(word))
  return isSaid || isFilms || wordsState(wordsOf(open.replace(/[[(][^\])]*[\])]/g, (bracket) => isPicture(bracket) ? ' 1080p ' : ' ')), code, own)
}

/** Picture resolutions stated in a release name ('hd' >= 1080, 'mid' 720, 'sd' < 720 or DVD/SD-BD). */
function statedPicture (name) {
  const text = String(name || '')
  const out = new Set()
  for (const m of text.matchAll(/(?<![0-9])(2160|1080|720|576|540|480)[pi]\b|\b\d{3,4}\s*[x×]\s*(2160|1080|720|576|540|480)\b/gi)) {
    const lines = Number(m[1] || m[2])
    out.add(lines >= 1080 ? 'hd' : lines >= 720 ? 'mid' : 'sd')
  }
  if (/\bDVD|\bSDBD|\bLD\b|Laserdisc|\bVHS/i.test(text)) out.add('sd')
  return out
}

/** Episode upscale reading from the list's rows (mirrors server hdSource.js windowHdSource). */
function episodeUpscaleReading (rows) {
  const says = (src) => rows.some((r) => r?.hdSource === src || r?.judged?.hdSource === src)
  const show = says('upscale') ? 'upscale' : (says('real') ? 'real' : (says('upscale-part') ? 'upscale-part' : null))
  if (show === 'upscale') return 'upscale'
  const best = rows.filter((r) => r?.seadexBest === true)
  const curated = best.length ? best : rows.filter((r) => r?.seadex === true)
  if (curated.length) {
    const stated = new Set(curated.flatMap((r) => [...statedPicture(r?.title || r?.name || '')]))
    if (stated.has('hd') && !stated.has('sd')) return 'real'
    if (stated.has('sd') && !stated.has('hd')) return 'upscale'
  }
  return show
}

/**
 * Resolution rung for one row under the upscale reading (mirrors server modalView.js resolutionRung):
 *  2 = curated best or native SD copy on an upscale show (unless it's a downscaled non-curated HD web/bd rip)
 *  1 = matches wanted resolution, or curated best (R118), or wanted is '' / Any
 *  0 = another resolution
 * -1 = explicitly named upscale / AI-enhanced
 */
function rowResolutionRung (r, wanted, hdReading) {
  const title = String(r?.title || r?.name || '')
  if (NAMED_UPSCALE.test(title)) return -1
  const want = String(wanted || '').replace(/p$/i, '')
  if (want && r?.seadexBest === true) return hdReading === 'upscale' ? 2 : 1
  const parsed = r?.judged?.parseObject || r?.parseObject || null
  if (hdReading === 'upscale' && want) {
    const pics = statedPicture(title)
    const isSd = pics.has('sd') && !pics.has('hd')
    const src = sourceClassOf(title, parsed)
    const downscaledHd = ['webdl', 'webrip', 'bd', 'remux'].includes(src) && !r?.seadexBest
    if (isSd && !downscaledHd) return 2
  }
  if (!want) return 1
  const res = detectResolution(title, parsed)
  return res === want ? 1 : 0
}

/** Effective alive rank (1 = live or unknown/nzb, 0 = explicit 0 seeders). */
function aliveOf (r, seeders) {
  if (r?.kind === 'nzb' || r?.source?.managed || r?.managed) return 1
  if (seeders == null) return 1
  return Number(seeders) > 0 ? 1 : 0
}

/** Seed health points (mirrors server releaseQuality.js scoreSeedHealth). */
function seedHealthPoints (seeders) {
  if (seeders == null || !Number.isFinite(Number(seeders))) return 0
  const n = Number(seeders)
  if (n <= 0) return -100
  if (n <= 2) return -55
  if (n <= 5) return -30
  if (n <= 9) return -15
  if (n <= 19) return -5
  if (n <= 49) return 0
  if (n <= 99) return 8
  return 15
}

/** Size efficiency points for modal ordering (capped below one seed-health step: healthOverSize). */
function sizeScorePoints (row, episodeMinutes, preferredSizeBand) {
  const bpe = bytesPerEpisode(row)
  if (!(bpe > 0)) return 0
  const band = sizeBand(bpe, episodeMinutes)
  if (preferredSizeBand && SIZE_BAND_NAMES.includes(preferredSizeBand)) {
    const wantIdx = SIZE_BAND_NAMES.indexOf(preferredSizeBand)
    const rowIdx = SIZE_BAND_NAMES.indexOf(band)
    if (rowIdx < 0) return 0
    if (rowIdx <= wantIdx) return 14
    return -Math.min(28, (rowIdx - wantIdx) * 14)
  }
  // Balanced default: standard/mini mildly preferred, huge slightly behind.
  return band === 'standard' ? 6 : band === 'mini' ? 8 : band === 'tiny' ? 4 : -4
}

/** Whether a release is trusted for this viewer, and why ('seadex' | 'tracker' | 'group' | null). */
function effectiveTrust (r, file, trustedGroups) {
  const h = hashOf(r)
  const fact = h ? file?.facts?.[h] : null
  if (r?.seadex === true || r?.seadexBest === true || r?.trustedBy === 'seadex') {
    return { trusted: true, trustedBy: 'seadex' }
  }
  if (fact?.trusted === true || r?.trustedBy === 'tracker' || r?.trustedBy === 'nyaa') {
    return { trusted: true, trustedBy: 'tracker' }
  }
  const group = groupOf(r)
  if (group && trustedGroups.length && trustedGroups.some((g) => groupsMatch(g, group))) {
    return { trusted: true, trustedBy: 'group' }
  }
  if (r?.trusted === true && r?.trustedBy !== 'group' && r?.trustedBy !== 'user') {
    const by = r?.trustedBy === 'nyaa' ? 'tracker' : (r?.trustedBy || 'tracker')
    return { trusted: true, trustedBy: by }
  }
  return { trusted: false, trustedBy: null }
}

/** Whether this viewer allows untrusted automatic downloads for this show. */
function untrustedPolicyFor (settings, userInitiated = false) {
  if (userInitiated) return 'allow'
  const showAllow = settings?.show?.allowUntrusted
  if (showAllow === true) return 'allow'
  if (showAllow === false) return 'never'
  const u = settings?.untrustedDownloads
  return u === 'allow' || u === 'never' || u === 'last' ? u : 'last'
}

/** Group standing: 2 = known/fansub group, 1 = other named group, 0 = anonymous/no group. */
function standingOf (r) {
  const j = r?.judged
  if (j?.nameWithoutStanding === true || r?.nameWithoutStanding === true) return 1
  if (j?.knownGroup === true || r?.knownGroup === true) return 2
  if (j?.knownGroup === false || r?.knownGroup === false) return 0
  if (isFansubRow(r)) return 2
  const g = groupOf(r).toLowerCase()
  if (NO_GROUP_SET.has(g)) return 0
  const folded = foldGroupFamily(g)
  if (['subsplease', 'erairaws', 'asw', 'ember', 'judas', 'varyg', 'toonshub', 'dkb', 'commie', 'doki', 'fff', 'coalguys', 'gg', 'horriblesubs'].includes(folded)) return 2
  return 1
}

/** Whether a release's server-computed labels or judged data mark it as a fansub. */
function isFansubRow (r) {
  if (r?.fansub === true || r?.groupCategory === 'fansub') return true
  if (r?.ladderSection === 'fansub') return true
  if (Array.isArray(r?.labels) && r.labels.some((l) => l?.cls === 'kind-fansub' || l?.text === 'Fansub')) return true
  return r?.judged?.isFansub === true
}

/** Episode runtime in minutes for size banding. */
function episodeMinutesOf (file) {
  const target = file?.target || file?.downloadTarget
  const d = Number(target?.duration)
  if (Number.isFinite(d) && d > 0) return d
  if (String(target?.format || '').toUpperCase() === 'MOVIE') return 100
  return 24
}

/** Size-band rank matching sortEngine.js (in-band closest-to-ceiling, unknown behind in-band, overflow closest-first). */
function sizeBandRank (band, wantBand) {
  if (band === 'unknown') return SIZE_BAND_NAMES.length
  const i = SIZE_BAND_NAMES.indexOf(band)
  const want = SIZE_BAND_NAMES.indexOf(wantBand)
  if (i < 0 || want < 0) return SIZE_BAND_NAMES.length
  if (i <= want) return want - i
  return SIZE_BAND_NAMES.length + (i - want)
}

/** Adult-gate stub read from `file.target` / `file.downloadTarget` (`mediaIsAdult`/`mediaGenres` or `isAdult`/`genres`). */
function targetNsfwStub (file, targetMeta) {
  const other = targetMeta === file?.target ? (file?.downloadTarget || {}) : (file?.target || {})
  const isAdult = Boolean(targetMeta.mediaIsAdult ?? targetMeta.isAdult ?? other.mediaIsAdult ?? other.isAdult)
  const genres = Array.isArray(targetMeta.mediaGenres)
    ? targetMeta.mediaGenres
    : Array.isArray(targetMeta.genres)
      ? targetMeta.genres
      : Array.isArray(other.mediaGenres)
        ? other.mediaGenres
        // An adult show whose list states no genres at all may be hentai: it is taken for one.
        : (Array.isArray(other.genres) ? other.genres : (isAdult ? ['Hentai'] : []))
  return { id: Number(file?.anilistId || targetMeta.anilistId || other.anilistId || 0), isAdult, genres }
}

/** Whether a row exceeds the viewer's autoGrabSize ceiling (megabytes units, matching AutoGrab). */
function isOverSizeBand (row, sizePref, episodeMinutes) {
  if (!sizePref || !SIZE_BAND_NAMES.includes(sizePref)) return false
  const bpe = bytesPerEpisode(row)
  if (!(bpe > 0)) return false
  const rowBand = sizeBand(bpe, episodeMinutes, 'megabytes')
  if (rowBand === 'unknown') return false
  return SIZE_BAND_NAMES.indexOf(rowBand) > SIZE_BAND_NAMES.indexOf(sizePref)
}

/** Whether a release is in another language than the viewer's, as its source says. @param {any} r */
const isForeignRow = (r) => r?.language?.foreign === true || r?.judged?.fallbackLanguage === true || r?.wideSection === 'foreign'

/** Whether a release contradicts the target's season (non-SeaDex rows declaring another season). */
function contradictsSeason (r, target) {
  const want = Number(target?.seasonHint)
  if (!Number.isFinite(want) || want <= 0) return false
  if (r?.seadex || r?.seadexBest) return false
  const p = r?.judged?.parseObject || r?.parseObject
  const declared = Number(p?.anime_season ?? p?.animeSeason)
  if (!Number.isFinite(declared) || declared <= 0 || declared === want) return false
  const keySeason = Number(target?.mappedSeason)
  if (want === 1 && keySeason > 1 && declared === keySeason) return false
  return true
}

/**
 * Why a release may not be played or downloaded without the viewer picking it, or null. The one rule for the row the player starts on,
 * the automatic download (torrents and Usenet posts alike) and the group window; the row stays listed for a pick by hand.
 * Reads a list file's row and a window's row (`modalRowOf`) the same.
 * @param {any} r
 * @param {{ existence?: Record<string, string> | null, excluded?: Set<string> | null, target?: any, isProven?: boolean, allowRemake?: boolean }} [o]
 *   `existence`: what is known of each release on its site; `excluded`: releases marked wrong or tried; `isProven`: its files were read
 *   and hold the episode, which says more than the season in its name; `allowRemake`: the viewer's re-encode setting
 * @returns {'excluded' | 'removed' | 'possible' | 'wrong_season' | 'whole_disc' | 'remake' | null}
 */
export function refusedByItself (r, { existence = null, excluded = null, target = null, isProven = false, allowRemake = true } = {}) {
  if (!r) return null
  const hash = hashOf(r)
  if (hash && excluded?.has(hash)) return 'excluded'
  if (hash && existence?.[hash] === 'deleted') return 'removed'
  if (r.stale === true || r.possibleMatch || r.possibleReason || r.possible?.badge || r.judged?.possibleMatch || r.wideSection === 'possible') return 'possible'
  if (!isProven && contradictsSeason(r, target)) return 'wrong_season'
  if (r.rawDisc === true || isRawDisc(r.title || r.name)) return 'whole_disc'
  if (r.remake && allowRemake === false) return 'remake'
  return null
}

/** What a row says that stands last for one of these reasons. @type {Record<string, { text: string, cls: string }>} */
const HELD_LABELS = Object.freeze({
  excluded: { text: 'Wrong episode', cls: 'chip-warn' },
  removed: { text: 'Removed from its site', cls: 'chip-bad' },
  wrong_season: { text: 'Different season', cls: 'chip-warn' }
})
const isHeld = (e) => Object.hasOwn(HELD_LABELS, String(e.refused))

/**
 * The lowest resolution rung that may go ahead of its place in the order: with a release at the wanted resolution there, none below it.
 * @param {any[]} entries
 */
const leadRungOf = (entries) => Math.min(1, Math.max(-1, ...entries.filter((e) => !isHeld(e) && !e.wrongSeason).map((e) => e.resRung)))

/**
 * Compute per-row quality + viewing-factors score for modal ordering.
 * Pure arithmetic over the release's server-parsed metadata and viewer preferences.
 */
function modalScoreOf (entry, ctx) {
  const { row, seeders, trusted, group, isFansub, uncensoredSource } = entry
  const title = String(row.title || '')
  const parsed = row.judged?.parseObject || row.parseObject || null
  const settings = ctx.settings
  const wanted = ctx.wanted
  let score = 0
  const breakdown = []
  const add = (label, pts) => { if (pts) { score += pts; breakdown.push({ label, points: pts }) } }

  // Curated (SeaDex)
  if (row.seadexBest) add('SeaDex best', 200)
  else if (row.seadex) add('SeaDex', 120)

  // Trusted
  if (trusted) add('Trusted', 60)

  // Preferred groups list
  const groups = Array.isArray(settings.groups) ? settings.groups : []
  if (groups.length && group) {
    const idx = groups.findIndex((g) => groupsMatch(g, group))
    if (idx >= 0) {
      const pts = settings.groupPriority === 'ladder' ? Math.max(30, 80 - idx * 10) : 80
      add('Preferred group', pts)
    }
  }

  // Source class (Remux > Blu-ray > WEB-DL > WEBRip > HDTV > DVD)
  const src = sourceClassOf(title, parsed)
  const srcPts = { remux: 32, bd: 26, webdl: 12, webrip: 6, hdtv: 4, dvd: 2, web: 3 }[src] ?? 3
  add('Source', srcPts)

  // Codec (AV1 > HEVC > AVC > MPEG) + 10-bit
  const codec = codecOf(title, parsed)
  const codecPts = { av1: 40, hevc: 30, avc: 12, mpeg: 0 }[codec] ?? 12
  add('Codec', codecPts)
  if (is10Bit(title, parsed)) add('10-bit', 12)

  // Audio codec
  add('Audio', audioScoreOf(title, parsed))

  // Dual audio / Dub preference
  const audioLang = String(settings.audioLanguage || 'jpn').toLowerCase()
  const preferDubs = settings.preferDubs === true || audioLang === 'eng'
  if (isDualAudio(title)) {
    add('Dual audio', preferDubs ? 45 : 8)
  } else if (isDubOnly(title)) {
    add(preferDubs ? 'English dub' : 'Dub only', preferDubs ? 40 : -35)
  }

  // Subtitle language match (non-English viewers)
  const subLang = String(settings.subtitleLanguage || 'eng').toLowerCase()
  if (subLang && subLang !== 'eng' && matchesSubtitleLang(title, subLang)) {
    add('Subtitle language', 25)
  }

  // Viewing factors: fansub, uncensored, hardsub, remake, superseded
  if (isFansub) add('Fansub', 12)
  if (UNCENSORED_RX.test(title) || uncensoredSource) add('Uncensored', 10)
  if (isHardsub(title)) add('Hardsub', -25)
  if (row.remake && settings.allowRemake === false) add('Re-encode', -80)
  if (row.judged?.superseded === true) add('Superseded', -120)

  // Seed health & size efficiency (health beats size)
  add('Seed health', seedHealthPoints(seeders))
  add('Size', sizeScorePoints(
    { ...row, episodesCovered: modalPackSpan(row, ctx.media) },
    ctx.episodeMinutes,
    settings.size || null
  ))

  // Resolution match bonus (secondary to prelude rung)
  const res = detectResolution(title, parsed)
  if (wanted && res === wanted) add('Resolution', 20)
  else if (res === '1080') add('Resolution', 10)

  return { total: score, rows: breakdown }
}

/**
 * Curated lead rank under viewer's untrusted policy (p5-5-1: under 'allow', a curated best with 1-2 seeders gives way
 * when a healthy download exists).
 */
function curatedRankOf (entry, untrustedPolicy, hasHealthyAlternative) {
  if (!entry.alive) return 0
  if (entry.row.seadexBest) {
    if (untrustedPolicy === 'allow' && entry.seeders != null && entry.seeders >= 1 && entry.seeders <= 2 && hasHealthyAlternative) {
      return 0
    }
    return 2
  }
  if (entry.row.seadex) return 1
  return 0
}

/** Compare two live modal entries according to the server's prelude + standing + swarm + score rules. */
function compareListEntries (a, b, ctx) {
  // 1. Alive
  if (a.alive !== b.alive) return b.alive - a.alive
  // Marked wrong, removed from its site, or another season's: behind everything else.
  if (isHeld(a) !== isHeld(b)) return isHeld(a) ? 1 : -1
  // 2. Target season contradiction
  if (a.wrongSeason !== b.wrongSeason) return a.wrongSeason - b.wrongSeason
  // 3. Resolution rung (with upscale reading)
  if (a.resRung !== b.resRung) return b.resRung - a.resRung
  // 4. Last-used group + release line continuity
  if (ctx.lastUsedKey) {
    const la = a.groupFolded === ctx.lastUsedKey ? 1 : 0
    const lb = b.groupFolded === ctx.lastUsedKey ? 1 : 0
    if (la !== lb) return lb - la
    if (la && ctx.lastUsedLine) {
      const ca = lineContinuityRank(a.lineRow, ctx.lastUsedLine, ctx.episodeMinutes)
      const cb = lineContinuityRank(b.lineRow, ctx.lastUsedLine, ctx.episodeMinutes)
      if (ca !== cb) return ca - cb
    }
  }
  // 5. SeaDex curated (alive; under 'allow', 1-2 seeder curated best gives way to healthy)
  const sa = curatedRankOf(a, ctx.untrustedPolicy, ctx.hasHealthy)
  const sb = curatedRankOf(b, ctx.untrustedPolicy, ctx.hasHealthy)
  if (sa !== sb) return sb - sa
  // 6. Pinned / preferred show group
  if (ctx.preferredKey) {
    const pa = a.groupFolded === ctx.preferredKey ? 1 : 0
    const pb = b.groupFolded === ctx.preferredKey ? 1 : 0
    if (pa !== pb) return pb - pa
  }
  // 7. Trusted first (when untrustedDownloads !== 'allow')
  if (ctx.trustedFirst && a.trusted !== b.trusted) return (b.trusted ? 1 : 0) - (a.trusted ? 1 : 0)
  // 8. Group standing (known > named > anonymous)
  if (a.standing !== b.standing) return b.standing - a.standing
  // 9. Weak swarm (1-3 seeders deprioritized vs healthy or unmeasured)
  if (a.weakSwarm !== b.weakSwarm) return a.weakSwarm - b.weakSwarm
  // 10. Weighted score (quality + viewing factors + health + size)
  if (a.score.total !== b.score.total) return b.score.total - a.score.total
  // 11. Same group: higher revision first
  if (a.groupFolded && a.groupFolded === b.groupFolded && a.version !== b.version) return b.version - a.version
  // 12. Newer date, then higher raw seeders, then stable original index
  if (a.uploadedMs !== b.uploadedMs) return b.uploadedMs - a.uploadedMs
  const sA = a.seeders ?? -1
  const sB = b.seeders ?? -1
  if (sA !== sB) return sB - sA
  return a.index - b.index
}

/** Hide lower revisions of the same group + resolution + source when a live newer revision exists. */
function filterSupersededRevisions (entries) {
  const keyOf = (e) => {
    if (!e.groupFolded) return ''
    const title = String(e.row.title || '')
    const parsed = e.row.judged?.parseObject || e.row.parseObject || null
    const isPack = Boolean(e.row.isBatch || e.row.batch || (Number(e.lineRow?.episodesCovered) || 0) > 1)
    return `${e.groupFolded}|${detectResolution(title, parsed) || '?'}|${sourceClassOf(title, parsed)}|${isPack ? 'pack' : 'ep'}`
  }
  const newestLive = new Map()
  for (const e of entries) {
    const k = keyOf(e)
    // (One that is not taken by itself, or another season's, does not stand in for a version that is.)
    if (!k || !e.alive || isHeld(e) || e.wrongSeason) continue
    if (!(newestLive.get(k) >= e.version)) newestLive.set(k, e.version)
  }
  const visible = []
  let hidden = 0
  for (const e of entries) {
    const k = keyOf(e)
    if (k && newestLive.has(k) && e.version < newestLive.get(k)) hidden++
    else visible.push(e)
  }
  return { visible, hidden }
}

/** Split duplicate unmeasured copies off the main list (keeps the first copy of each `copyKey`). */
function partitionUnconfirmedCopies (entries) {
  const measured = new Set()
  for (const e of entries) {
    if (e.copyKey && e.seeders != null && e.row.kind !== 'nzb') measured.add(e.copyKey)
  }
  const kept = new Set()
  const main = []
  const unconfirmed = []
  for (const e of entries) {
    const isUnmeasured = e.seeders == null && e.row.kind !== 'nzb'
    if (e.copyKey && isUnmeasured && (measured.has(e.copyKey) || kept.has(e.copyKey))) {
      unconfirmed.push(e)
      continue
    }
    if (e.copyKey) kept.add(e.copyKey)
    main.push(e)
  }
  return { main, unconfirmed }
}

/**
 * Diversify the head of Recommended into ladder sections (mirrors server variety.js):
 *  1. recent (lastSelected hash, else lastUsed group)
 *  2. seadex (alive curated rows)
 *  3. fansub (up to 3 distinct profiles)
 *  4. disc (up to 2 distinct remux/bd profiles)
 *  5. ripper (simulcast SubsPlease, languages Erai-raws, small ASW/EMBER, only-here)
 *  6. remaining rows in comparator order (ladderSection: null)
 * A place ahead is never given to a release of another season, one marked wrong or removed, nor (last used and Curated Best apart) to
 * one below the wanted resolution while that one is there: such a row stays where the order put it.
 */
function buildDiversifiedLadder (sorted, ctx) {
  const taken = new Set()
  const out = []
  const profileOf = (e) => {
    const title = String(e.row.title || '')
    const parsed = e.row.judged?.parseObject || e.row.parseObject || null
    const src = sourceClassOf(title, parsed)
    const codec = codecOf(title, parsed)
    const band = sizeBand(bytesPerEpisode(e.lineRow), ctx.episodeMinutes)
    return `${src}|${codec}|${band}`
  }
  const claim = (idx, section) => {
    taken.add(idx)
    out.push({ entry: sorted[idx], ladderSection: section })
  }
  const mayStand = (e) => !isHeld(e) && !e.wrongSeason
  const leadRung = leadRungOf(sorted)
  const firstStanding = (pred) => sorted.findIndex((e, idx) => !taken.has(idx) && mayStand(e) && pred(e))
  const firstFree = (pred) => firstStanding((e) => (e.resRung >= leadRung || e.row.seadexBest === true) && pred(e))

  // Section 1: recent
  if (out.length < VARIETY_TOP_N) {
    let i = ctx.lastSelected ? firstStanding((e) => e.hash === ctx.lastSelected && e.alive) : -1
    if (i < 0 && ctx.lastUsedKey) i = firstStanding((e) => e.groupFolded === ctx.lastUsedKey && e.alive)
    if (i >= 0) claim(i, 'recent')
  }

  // Section 2: seadex (alive)
  while (out.length < VARIETY_TOP_N) {
    const i = firstFree((e) => (e.row.seadex === true || e.row.seadexBest === true) && e.alive)
    if (i < 0) break
    claim(i, 'seadex')
  }

  // Section 3: fansubs (up to 3)
  const fansubProfiles = new Set()
  for (let n = 0; n < FANSUB_SLOTS && out.length < VARIETY_TOP_N; n++) {
    let i = firstFree((e) => e.isFansub && !fansubProfiles.has(profileOf(e)))
    if (i < 0) i = firstFree((e) => e.isFansub)
    if (i < 0) break
    fansubProfiles.add(profileOf(sorted[i]))
    claim(i, 'fansub')
  }

  // Section 4: disc (up to 2)
  const discSources = new Set()
  const discProfiles = new Set()
  const isPinnableDisc = (e) => {
    const src = sourceClassOf(e.row.title, e.row.judged?.parseObject || e.row.parseObject)
    return (src === 'remux' || src === 'bd') && !e.row.rawDisc && !isRawDisc(e.row.title)
  }
  for (let n = 0; n < BD_LEAD_SLOTS && out.length < VARIETY_TOP_N; n++) {
    let i = n === 0 ? firstFree((e) => isPinnableDisc(e) && sourceClassOf(e.row.title, e.row.parseObject) === 'remux') : -1
    if (i < 0) i = firstFree((e) => isPinnableDisc(e) && !discSources.has(sourceClassOf(e.row.title, e.row.parseObject)))
    if (i < 0) i = firstFree((e) => isPinnableDisc(e) && !discProfiles.has(profileOf(e)))
    if (i < 0) break
    discSources.add(sourceClassOf(sorted[i].row.title, sorted[i].row.parseObject))
    discProfiles.add(profileOf(sorted[i]))
    claim(i, 'disc')
  }

  // Section 5: rippers (simulcast, languages, small)
  for (const role of ['simulcast', 'languages', 'small']) {
    if (out.length >= VARIETY_TOP_N) break
    const names = KEPT_RIPPER_PLACES[role]
    let i = -1
    for (const g of names) {
      i = firstFree((e) => e.groupFolded === g && e.alive)
      if (i >= 0) break
    }
    if (i >= 0) claim(i, 'ripper')
  }

  // Section 6: remainder in comparator order
  for (let idx = 0; idx < sorted.length; idx++) {
    if (!taken.has(idx)) claim(idx, null)
  }
  return out
}

/**
 * Crown Best (first non-SeaDex, non-unproven alive row) and lead with Last used > Curated Best > Best
 * (owner 2026-11-03: "Last used > Curated Best > Best").
 */
function crownAndLead (ladder) {
  let bestAt = -1
  const leadRung = leadRungOf(ladder.map((item) => item.entry))
  for (let i = 0; i < ladder.length; i++) {
    const e = ladder[i].entry
    const r = e.row
    if (!r.seadex && !r.seadexBest && !r.possibleMatch && !r.rawDisc && e.alive && !isHeld(e) && !e.wrongSeason && e.resRung >= leadRung) {
      bestAt = i
      break
    }
  }
  const tagged = ladder.map((item, i) => ({
    ...item,
    isBest: i === bestAt
  }))
  const lead = []
  const used = new Set()
  const takeFirst = (pred) => {
    const i = tagged.findIndex((x, idx) => !used.has(idx) && pred(x))
    if (i >= 0) { used.add(i); lead.push(tagged[i]) }
  }
  takeFirst((x) => x.ladderSection === 'recent')
  takeFirst((x) => x.entry.row.seadexBest === true && !isHeld(x.entry) && !x.entry.wrongSeason)
  takeFirst((x) => x.isBest)
  for (let i = 0; i < tagged.length; i++) if (!used.has(i)) lead.push(tagged[i])
  return lead
}

/** Rebuild viewer-dependent card fields for a release row (matches modalCard.js label order, plain-Node safe). */
function rowPatchFor (entry, { ladderSection = null, isBest = false, usenetOn = false, ctx }) {
  const r = entry.row
  const type = isBest ? 'best' : null
  const cardType = isBest && !r.seadex ? 'best' : 'default'
  const crown = ladderSection === 'recent' ? 'lastUsed' : (r.seadexBest ? 'curatedBest' : (isBest ? 'best' : null))
  const groupPref = ctx.preferredKey && entry.groupFolded === ctx.preferredKey
    ? { source: 'override', episode: null }
    : (ctx.lastUsedKey && entry.groupFolded === ctx.lastUsedKey && ladderSection === 'recent'
      ? { source: 'lastUsed', episode: ctx.lastUsedEpisode }
      : null)
  const preferredHit = !!groupPref
  const sectionLabel = ladderSectionLabel(ladderSection)
  const showSection = !!sectionLabel && ladderSection !== 'seadex' && !(ladderSection === 'recent' && preferredHit)
  const overSize = !!(r.seadex && isOverSizeBand(entry.lineRow, ctx.settings.size, ctx.episodeMinutes))
  /** @type {Array<{ text: string, cls: string, title?: string }>} */
  const labels = []
  if (isHeld(entry)) labels.push(HELD_LABELS[entry.refused])
  if (r.possible?.badge) {
    labels.push({
      text: cleanReleaseBadgeText(r.possible.badge),
      cls: r.possible.cls || 'chip-warn',
      ...(r.possible.why ? { title: r.possible.why } : {})
    })
  }
  if (cardType === 'best') labels.push({ text: 'Best', cls: 'chip-good' })
  if (preferredHit) {
    labels.push(groupPref?.source === 'override'
      ? { text: 'Your choice', cls: 'chip-neutral' }
      : { text: 'Last used', cls: 'chip-neutral', ...(groupPref?.episode != null ? { title: `Used for episode ${groupPref.episode}` } : {}) })
  }
  if (showSection) labels.push({ text: sectionLabel, cls: `section-${ladderSection}` })
  if (r.seadex) {
    labels.push({
      text: r.seadexBest ? 'Curated Best' : 'Curated Alternative',
      cls: r.seadexBest ? 'seadex-badge seadex-badge-best' : 'seadex-badge',
      title: r.seadexBest ? 'Picked as the best version on SeaDex, a site where fans compare versions' : 'An alternative pick on SeaDex, a site where fans compare versions'
    })
  }
  if (overSize) {
    labels.push({ text: 'Too big to auto-download', cls: 'chip-warn', title: 'Curated, but bigger than your download size setting: automatic downloads take a copy that fits.' })
  }
  if (entry.isFansub && ladderSection !== 'fansub') labels.push({ text: 'Fansub', cls: 'kind-fansub' })
  if (r.remake) labels.push({ text: 're-encode', cls: 'chip-warn' })
  if (r.rawDisc) labels.push({ text: 'Whole disc', cls: 'chip-bad', title: 'A whole Blu-ray or DVD, not a playable episode' })
  const seedInfo = seederTier(entry.seeders)
  return {
    seeders: entry.seeders,
    trusted: entry.trusted,
    trustedBy: entry.trustedBy,
    // On the row, so that the window does not start it or tick it either. (One nobody could count is told apart by having no reason.)
    ...(isHeld(entry) && !unmeasuredProven({ ...r, seeders: entry.seeders }) ? { possibleReason: entry.refused } : {}),
    ...(r.kind === 'nzb' ? { usenetUnconfigured: !usenetOn } : {}),
    type,
    cardType,
    crown,
    ladderSection,
    sectionLabel: sectionLabel || null,
    labels,
    seedTier: seedInfo?.tier ?? r.seedTier ?? null,
    scoreBreakdown: entry.score
  }
}

/**
 * Check if the viewer's preferences match `file.profile` and have no personal continuity/exclusions/fresh seeder checks.
 * When true, `file.default` already holds the exact server-computed order and pick.
 */
function canUseFileDefault (file, viewer) {
  if (!file?.default?.sections || !file?.profile) return false
  if (viewer?.lastUsed || viewer?.lastSelected || viewer?.userInitiated || viewer?.strictGroup) return false
  if (viewer?.strictResolution && String(viewer?.settings?.resolution ?? '').replace(/p$/i, '')) return false
  if (viewer?.settings?.groupPriority === 'ladder') return false
  if (Array.isArray(viewer?.excludeHashes) && viewer.excludeHashes.length > 0) return false
  if (Array.isArray(viewer?.excludeNzbPosts) && viewer.excludeNzbPosts.length > 0) return false
  if (normJson(viewer?.settings) !== normJson(file.profile)) return false
  const checks = viewer?.seederChecks
  if (checks && typeof checks === 'object' && Object.keys(checks).length > 0) {
    const releases = Array.isArray(file.releases) ? file.releases : []
    for (const r of releases) {
      const h = hashOf(r)
      if (!h || !checks[h]) continue
      const probe = { hash: h, seeders: r.seeders }
      applySeederCheck(probe, checks, viewer.now)
      if (probe.seeders !== r.seeders) return false
    }
  }
  return true
}

/**
 * Pure client-side ordering of an episode's `.list.json` file for a viewer (`viewerOf(...)`).
 * Produces an `order` object accepted by `orderedList.js` `listInOrder(file, order)`.
 * @param {any} file the published `.list.json`
 * @param {{ settings?: Record<string, any>, lastUsed?: any, lastSelected?: string | null, excludeHashes?: string[],
 *   seederChecks?: Record<string, any>, userInitiated?: boolean, now?: number }} viewer
 */
export function orderListFile (file, viewer = {}) {
  if (!file || typeof file !== 'object') return null
  const releases = Array.isArray(file.releases) ? file.releases : Array.isArray(file.sections?.raw) ? file.sections.raw : null
  if (!releases) return null

  const settings = viewer.settings || {}
  const adult = settings.adult || 'none'
  const wanted = String(settings.resolution ?? '').replace(/p$/i, '')

  // 1. Adult show gate (classifyNsfwMode): adult content off blocks adult works completely.
  const targetMeta = file.target || file.downloadTarget || {}
  const nsfwMode = classifyNsfwMode(targetNsfwStub(file, targetMeta), { adult })
  if (nsfwMode == null) {
    return {
      sections: { recommended: [], usenet: [], foreign: [], possible: [], unseeded: [], unconfirmed: [] },
      rows: {},
      pick: null,
      pickObj: { btih: null, pass: false, unknownSwarm: false, reason: 'adult_blocked', usenetHeld: false },
      autoplay: null,
      hiddenRevisions: 0,
      resolution: { relaxed: !!wanted, matched: 0, wanted },
      adultBlocked: true
    }
  }

  const holdsAdult = adult !== 'hentai' && nsfwMode === 'sfw'
  const adultOff = adult === 'none'
  const isBlockedAdult = (r) => {
    const h = hashOf(r)
    const adultCopy = isAdultRow(r) || (h && file.facts?.[h]?.adultCopy === true)
    return adultCopy && (adultOff || holdsAdult)
  }

  const episode = Number(file.episode ?? targetMeta.nextEpisode ?? 1)
  const excluded = new Set((viewer.excludeHashes || []).map((h) => String(h).toLowerCase()))
  const refusedOf = (r) => refusedByItself(r, { existence: file.existence, excluded, target: targetMeta, isProven: proofForHash(file, hashOf(r), episode, r).verified, allowRemake: settings.allowRemake })

  // 2. Fast-path: exact match with file.profile and no viewer overrides/checks -> reuse server's file.default verbatim (unless
  // what it starts with is not to be played by itself).
  const leads = [file.default?.autoplayIndex, file.default?.sections?.recommended?.[0]].filter((i) => Number.isInteger(i) && releases[i])
  if (canUseFileDefault(file, viewer) && !leads.some((i) => refusedOf(releases[i]))) {
    const d = file.default
    const hiddenAdult = new Set()
    for (let i = 0; i < releases.length; i++) if (isBlockedAdult(releases[i])) hiddenAdult.add(i)
    const sections = {
      recommended: [...(d.sections.recommended || [])],
      usenet: [...(d.sections.usenet || [])],
      foreign: [...(d.sections.foreign || [])],
      possible: [...(d.sections.possible || [])],
      unseeded: [...(d.sections.unseeded || [])],
      unconfirmed: [...(d.sections.unconfirmed || [])]
    }
    return {
      sections,
      rows: d.rows || {},
      pick: Number.isInteger(d.pickIndex) ? d.pickIndex : null,
      pickObj: d.pick ?? null,
      autoplay: Number.isInteger(d.autoplayIndex) ? d.autoplayIndex : null,
      hiddenRevisions: Number(d.hiddenRevisions) || 0,
      resolution: d.resolution ?? { relaxed: false, matched: sections.recommended.length, wanted },
      ...(Array.isArray(d.sections.raw) ? { raw: [...d.sections.raw] } : {}),
      hiddenAdult
    }
  }

  // 3. Full client-side ordering over `file.releases`.

  const blacklist = new Set((Array.isArray(settings.blacklist) ? settings.blacklist : []).map((g) => foldGroup(g)).filter(Boolean))
  const trustedGroups = Array.isArray(settings.trustedGroups) ? settings.trustedGroups : []
  const usenetOn = settings.usenet?.enabled === true
  const policy = untrustedPolicyFor(settings, !!viewer.userInitiated)
  const trustedFirst = policy !== 'allow'
  const episodeMinutes = episodeMinutesOf(file)
  const media = { format: targetMeta.format || null, episodes: targetMeta.episodes || null }
  const lastUsedKey = foldGroupFamily(viewer.lastUsed?.group || '')
  const lastUsedLine = viewer.lastUsed && (viewer.lastUsed.resolution || viewer.lastUsed.bytesPerEpisode)
    ? { resolution: viewer.lastUsed.resolution ? String(viewer.lastUsed.resolution) : null, bytesPerEpisode: viewer.lastUsed.bytesPerEpisode || null }
    : null
  const preferredKey = foldGroupFamily(settings.show?.preferredGroup || '')
  const lastSelected = String(viewer.lastSelected || '').toLowerCase()
  const subLang = String(settings.subtitleLanguage || 'eng').toLowerCase()
  const audioLang = String(settings.audioLanguage || 'jpn').toLowerCase()

  const hiddenAdult = new Set()
  const allEntries = []
  const uncensoredShow = releases.some((r) => UNCENSORED_RX.test(String(r?.title || '')) || CENSORED_RX.test(String(r?.title || '')))
  const hdReading = episodeUpscaleReading(releases)

  for (let i = 0; i < releases.length; i++) {
    const r = releases[i]
    if (!r || typeof r !== 'object') continue
    if (r.wideSection === 'private' || r.private === true || r.privateTracker) continue
    if (r.onlyAsPick === true) continue
    if (isBlockedAdult(r)) { hiddenAdult.add(i); continue }

    const h = hashOf(r)
    const seedProbe = { hash: h, seeders: r.seeders }
    if (viewer.seederChecks && Object.keys(viewer.seederChecks).length) {
      applySeederCheck(seedProbe, viewer.seederChecks, viewer.now)
    }
    const seeders = Number.isSafeInteger(seedProbe.seeders) ? seedProbe.seeders : null
    const group = groupOf(r)
    const groupFolded = foldGroupFamily(group)
    const groupExact = foldGroup(group)
    if (groupExact && blacklist.has(groupExact)) continue

    const trust = effectiveTrust(r, file, trustedGroups)
    const parsed = r.judged?.parseObject || r.parseObject || null
    const src = sourceClassOf(r.title, parsed)
    const uncensoredSource = uncensoredShow && (src === 'bd' || src === 'remux') && !CENSORED_RX.test(String(r.title || ''))
    const alive = aliveOf(r, seeders)
    const lineRow = {
      title: r.title,
      parseObject: parsed,
      size: r.size,
      sizeIsPerFile: r.sizeIsPerFile,
      episodesCovered: modalPackSpan(r, media)
    }
    allEntries.push({
      index: i,
      row: r,
      hash: h,
      copyKey: typeof r.copyKey === 'string' ? r.copyKey : '',
      seeders,
      alive,
      group,
      groupFolded,
      trusted: trust.trusted,
      trustedBy: trust.trustedBy,
      isFansub: isFansubRow(r),
      standing: standingOf(r),
      weakSwarm: r.kind !== 'nzb' && seeders != null && seeders >= 1 && seeders <= WEAK_SWARM_MAX_SEEDERS ? 1 : 0,
      wrongSeason: contradictsSeason(r, targetMeta) ? 1 : 0,
      refused: refusedOf(r),
      resRung: rowResolutionRung(r, wanted, hdReading),
      version: releaseVersionOf(r.title, parsed),
      uploadedMs: Date.parse(String(r.uploaded || r.judged?.date || '')) || 0,
      uncensoredSource,
      lineRow,
      score: { total: 0, rows: [] }
    })
  }

  const usenetEntries = []
  const possibleEntries = []
  const foreignEntries = []
  const torrentCandidates = []

  for (const e of allEntries) {
    const r = e.row
    if (r.kind === 'nzb' || r.wideSection === 'usenet') {
      usenetEntries.push(e)
      continue
    }
    if (r.possibleReason || r.possible?.badge || r.stale === true || r.judged?.possibleMatch || r.wideSection === 'possible') {
      possibleEntries.push(e)
      continue
    }
    const isForeign = r.language?.foreign === true || r.judged?.fallbackLanguage === true || r.wideSection === 'foreign'
    if (isForeign) {
      // If viewer's subtitle/audio language matches this foreign row, promote it into main candidates.
      const viewerMatchesForeign = (subLang && subLang !== 'eng' && matchesSubtitleLang(r.title, subLang)) ||
        (audioLang && audioLang !== 'jpn' && audioLang !== 'eng' && matchesSubtitleLang(r.title, audioLang))
      if (!viewerMatchesForeign) {
        foreignEntries.push(e)
        continue
      }
    }
    torrentCandidates.push(e)
  }

  // Separate unmeasured proven rows & dead rows from active torrent candidates.
  const unmeasuredProvenEntries = []
  const deadEntries = []
  const liveEntries = []
  for (const e of torrentCandidates) {
    const probe = { ...e.row, seeders: e.seeders }
    if (unmeasuredProven(probe)) {
      unmeasuredProvenEntries.push(e)
    } else if (!e.alive) {
      deadEntries.push(e)
    } else {
      liveEntries.push(e)
    }
  }

  // Resolution relaxation over live torrents (keeping native SD on upscale shows and curated best).
  // R233/R261/R286: when the user explicitly hand-picked a resolution in the release window (`strictResolution`),
  // show ONLY that resolution — never relax to other resolutions or inject curated-at-another-resolution.
  const strictResolution = viewer.strictResolution === true
  const strictWant = String(wanted || '').replace(/p$/i, '')
  const matchesStrictRes = (e) => {
    if (!strictWant) return true
    const title = String(e?.row?.title || e?.row?.name || '')
    const parsed = e?.row?.judged?.parseObject || e?.row?.parseObject || null
    return detectResolution(title, parsed) === strictWant
  }
  let filteredLive = liveEntries
  let filteredUnmeasuredProven = unmeasuredProvenEntries
  let filteredUsenet = usenetEntries
  let filteredForeign = foreignEntries
  let filteredPossible = possibleEntries
  let filteredDead = deadEntries
  let resolutionMeta = { relaxed: false, matched: liveEntries.length, wanted }
  if (wanted) {
    const atWanted = liveEntries.filter((e) =>
      strictResolution
        ? matchesStrictRes(e)
        : (e.resRung === 2 || e.resRung === 1 || (e.row.seadexBest === true && !NAMED_UPSCALE.test(String(e.row.title || ''))))
    )
    if (strictResolution) {
      filteredLive = atWanted
      filteredUnmeasuredProven = unmeasuredProvenEntries.filter(matchesStrictRes)
      filteredUsenet = usenetEntries.filter(matchesStrictRes)
      filteredForeign = foreignEntries.filter(matchesStrictRes)
      filteredPossible = possibleEntries.filter(matchesStrictRes)
      filteredDead = deadEntries.filter(matchesStrictRes)
      resolutionMeta = { relaxed: false, matched: atWanted.length, wanted }
    } else if (atWanted.length >= MIN_ROWS_AT_RESOLUTION) {
      filteredLive = atWanted
      resolutionMeta = { relaxed: false, matched: atWanted.length, wanted }
    } else {
      filteredLive = liveEntries
      resolutionMeta = { relaxed: true, matched: atWanted.length, wanted }
    }
  }

  const hasHealthy = filteredLive.some((e) => e.seeders == null || e.seeders >= 4)
  const ctx = {
    settings,
    wanted,
    media,
    episode,
    episodeMinutes,
    untrustedPolicy: policy,
    trustedFirst,
    hasHealthy,
    lastUsedKey,
    lastUsedLine,
    lastUsedEpisode: viewer.lastUsed?.episode ?? null,
    preferredKey,
    lastSelected
  }

  for (const e of [...filteredLive, ...filteredUnmeasuredProven, ...filteredDead, ...filteredForeign, ...filteredUsenet]) {
    e.score = modalScoreOf(e, ctx)
  }

  // Sort live candidates, hide superseded revisions, split unconfirmed copies, build ladder & crowns.
  filteredLive.sort((a, b) => compareListEntries(a, b, ctx))
  const { visible: revVisible, hidden: hiddenRevisions } = filterSupersededRevisions(filteredLive)
  const { main: mainLive, unconfirmed: unconfirmedEntries } = partitionUnconfirmedCopies(revVisible)
  const ladder = buildDiversifiedLadder(mainLive, ctx)
  const led = crownAndLead(ladder)

  // Sort secondary buckets consistently.
  filteredUnmeasuredProven.sort((a, b) => compareListEntries(a, b, ctx))
  filteredDead.sort((a, b) => compareListEntries(a, b, ctx))
  filteredForeign.sort((a, b) => compareListEntries(a, b, ctx))
  filteredPossible.sort((a, b) => (b.row.stale ? 1 : 0) - (a.row.stale ? 1 : 0) || a.index - b.index)

  // Build per-row diffs.
  /** @type {Record<number, Record<string, any>>} */
  const rowDiffs = {}
  for (const item of led) {
    rowDiffs[item.entry.index] = rowPatchFor(item.entry, { ladderSection: item.ladderSection, isBest: item.isBest, usenetOn, ctx })
  }
  for (const e of [...filteredUnmeasuredProven, ...filteredUsenet, ...filteredForeign, ...filteredPossible, ...filteredDead, ...unconfirmedEntries]) {
    if (!(e.index in rowDiffs)) {
      rowDiffs[e.index] = rowPatchFor(e, { ladderSection: null, isBest: false, usenetOn, ctx })
    }
  }

  // The ones not shown at this resolution are still in the raw list, and say why as well.
  for (const e of liveEntries) if (isHeld(e) && !(e.index in rowDiffs)) rowDiffs[e.index] = rowPatchFor(e, { usenetOn, ctx })

  // Recommended section holds led rows followed by unmeasuredProven (rankedModalView splits trailing unmeasuredProven).
  const recommendedIdx = [...led.map((x) => x.entry.index), ...filteredUnmeasuredProven.map((e) => e.index)]

  // Autoplay: first led row that may be taken by itself (`refusedByItself`) matching viewer's audio/provider preference, else the first
  // one; at the wanted resolution while there is one, or the release the viewer picked for this episode before.
  const playable = led.filter((x) => x.entry.alive && !x.entry.refused)
  const playRung = Math.min(1, Math.max(-1, ...playable.map((x) => x.entry.resRung)))
  const autoplayPool = playable.filter((x) => x.entry.resRung >= playRung || (lastSelected && x.entry.hash === lastSelected))
  const providers = Array.isArray(settings.torrentProvider) ? settings.torrentProvider.map((p) => String(p).toLowerCase()) : []
  const preferDubs = settings.preferDubs === true || audioLang === 'eng'
  let autoplayItem = null
  if (autoplayPool.length) {
    autoplayItem = autoplayPool.find((x) => {
      const t = String(x.entry.row.title || '')
      const dubMatch = !preferDubs || isDualAudio(t) || isDubOnly(t)
      const provMatch = !providers.length || providers.some((p) => groupsMatch(p, x.entry.group) || detectStreamingService(t).toLowerCase() === p)
      return dubMatch && provMatch
    }) || autoplayPool[0]
  }

  // Compute AutoGrab's choice for `pick` (used by hand-queue NZB selection and download callers).
  const choice = chooseListFileDownload(file, viewer)
  let pickIndex = null
  let pickObj = null
  if (choice) {
    if (choice.pickObj) {
      pickObj = choice.pickObj
    } else if (choice.pickRow) {
      const ph = hashOf(choice.pickRow)
      const found = ph ? releases.findIndex((r) => hashOf(r) === ph && r.kind === choice.pickRow.kind) : -1
      if (found >= 0) pickIndex = found
      pickObj = {
        btih: ph || null,
        pass: true,
        unknownSwarm: choice.unknownSwarm === true,
        reason: null,
        name: choice.pickRow.title ?? choice.pickRow.name ?? null,
        ...(choice.pickRow.displayName ? { displayName: choice.pickRow.displayName } : {}),
        size: choice.pickRow.size ?? null,
        kind: choice.pickRow.kind === 'nzb' ? 'nzb' : 'torrent',
        via: choice.pickRow.kind === 'nzb' ? 'usenet' : 'shiro',
        ...(choice.pickRow.kind === 'nzb' ? { nzb: choice.pickRow.nzb ?? null, nzbSelectedFiles: choice.pickFiles || [] } : {}),
        selectedFiles: choice.pickFiles || []
      }
    } else {
      pickObj = {
        btih: null,
        pass: false,
        unknownSwarm: choice.unknownSwarm === true,
        reason: choice.reason || 'no_match',
        usenetHeld: choice.usenetHeld === true,
        ...(choice.detail ? { detail: choice.detail } : {})
      }
    }
  }

  const strictRawIdx = (strictResolution && strictWant)
    ? releases.reduce((acc, r, i) => {
        if (r?.wideSection === 'private' || r?.onlyAsPick === true || hiddenAdult.has(i)) return acc
        const parsed = r?.judged?.parseObject || r?.parseObject || null
        if (detectResolution(String(r?.title || r?.name || ''), parsed) === strictWant) acc.push(i)
        return acc
      }, [])
    : null

  return {
    sections: {
      recommended: recommendedIdx,
      usenet: filteredUsenet.map((e) => e.index),
      foreign: filteredForeign.map((e) => e.index),
      possible: filteredPossible.map((e) => e.index),
      unseeded: filteredDead.map((e) => e.index),
      unconfirmed: unconfirmedEntries.map((e) => e.index)
    },
    ...(strictRawIdx ? { raw: strictRawIdx } : {}),
    rows: rowDiffs,
    pick: pickIndex,
    pickObj,
    autoplay: autoplayItem ? autoplayItem.entry.index : null,
    hiddenRevisions,
    resolution: resolutionMeta,
    hiddenAdult
  }
}

/**
 * Find the server's verified file proof for a hash from `file.proofs` (`${hash}|${ep}`), or fallback to `file.walk.verified`
 * / `file.facts[hash].proven` / `row.delivery` when `file.proofs` is absent.
 */
function proofForHash (file, hash, episode, releaseRow) {
  if (!hash) return { verified: false, files: [], privateOnly: false }
  const proofs = file?.proofs
  if (proofs === null) return { verified: false, files: [], privateOnly: false }
  if (proofs && typeof proofs === 'object') {
    const exact = proofs[`${hash}|${episode ?? ''}`]
    let check = exact
    if (!check) {
      const prefix = `${hash}|`
      for (const [k, v] of Object.entries(proofs)) {
        if (k.startsWith(prefix)) { check = v; break }
      }
    }
    if (!check) return { verified: false, files: [], privateOnly: false }
    const verified = check?.verification?.verdict === 'verified'
    const files = Array.isArray(check?.files) ? check.files : []
    return { verified, files, privateOnly: check?.privateOnly === true }
  }
  // Fallback when a synthetic/older list file has no `proofs` table: rely on `walk.verified` or `facts[h].proven` / `delivery`.
  const walkVerified = Array.isArray(file?.walk?.verified) && file.walk.verified.some((h) => String(h).toLowerCase() === hash)
  const factProven = file?.facts?.[hash]?.proven === 'walk' || file?.facts?.[hash]?.proven === 'files'
  const deliveryFiles = Array.isArray(releaseRow?.delivery?.selectedFiles) ? releaseRow.delivery.selectedFiles : []
  if (walkVerified || factProven || deliveryFiles.length) {
    return { verified: true, files: deliveryFiles, privateOnly: false }
  }
  return { verified: false, files: [], privateOnly: false }
}

/**
 * Pure client-side AutoGrab download choice over a `.list.json` file (reads `downloadRows`, `downloadRowsBy`, `proofs`,
 * `existence`, `facts`, `answer`, and `releases` — ZERO network calls, ZERO remote manifest checks).
 *
 * Returns a `choice` object for `orderedList.js` `downloadFromChoice(file, choice)`.
 * @param {any} file
 * @param {{ settings?: Record<string, any>, lastUsed?: any, excludeHashes?: string[], userInitiated?: boolean }} viewer
 */
export function chooseListFileDownload (file, viewer = {}) {
  if (!file || typeof file !== 'object') return null
  const settings = viewer.settings || {}
  const targetMeta = file.downloadTarget || file.target || {}
  const episode = Number(file.episode ?? targetMeta.nextEpisode ?? 1)
  const adult = settings.adult || 'none'

  // 1. Adult show gate.
  const nsfwMode = classifyNsfwMode(targetNsfwStub(file, targetMeta), { adult })
  if (nsfwMode == null) {
    return { pick: null, reason: 'adult_blocked', usenetHeld: false }
  }
  // Unchecked `.list.json` (`file.proofs === null`): fall back cleanly to POST /rank instead of guessing without proofs.
  if (file.proofs === null) return null

  // 2. Fast-path: default profile with no exclusions/continuity/hand-pick -> server's default pick stands verbatim.
  if (canUseFileDefault(file, viewer) && file.default?.pick) {
    const dp = file.default.pick
    const pickHash = String(dp.btih || '').toLowerCase()
    const releases = Array.isArray(file.releases) ? file.releases : []
    const matchedRow = pickHash ? releases.find((r) => hashOf(r) === pickHash) : null
    return {
      pick: null,
      pickRow: matchedRow || null,
      pickObj: dp,
      usenetHeld: dp.usenetHeld === true
    }
  }

  const wanted = String(settings.resolution ?? '').replace(/p$/i, '')
  const rawDownloadRows = downloadRowsForResolution(file, wanted)
  if (!Array.isArray(rawDownloadRows)) return null // resolution variant absent in file -> caller falls back to /rank

  const releases = Array.isArray(file.releases) ? file.releases : []
  const releaseByHash = new Map()
  for (const r of releases) {
    const h = hashOf(r)
    if (h && r.kind !== 'nzb' && !releaseByHash.has(h)) releaseByHash.set(h, r)
  }

  const holdsAdult = adult !== 'hentai' && nsfwMode === 'sfw'
  const adultOff = adult === 'none'
  const isBlockedAdult = (r) => {
    const h = hashOf(r)
    const adultCopy = isAdultRow(r) || (h && file.facts?.[h]?.adultCopy === true)
    return adultCopy && (adultOff || holdsAdult)
  }

  const excluded = new Set((viewer.excludeHashes || []).map((h) => String(h).toLowerCase()))
  // A record names a post `nzb:<site>:<id>` (nzbJobRetry.js `postOf`); a row here says its site and id.
  const postName = (p) => String(p || '').toLowerCase().replace(/^nzb:/, '')
  const excludedNzb = new Set((viewer.excludeNzbPosts || []).map(postName).filter(Boolean))
  const blacklist = new Set((Array.isArray(settings.blacklist) ? settings.blacklist : []).map((g) => foldGroup(g)).filter(Boolean))
  const trustedGroups = Array.isArray(settings.trustedGroups) ? settings.trustedGroups : []
  const policy = untrustedPolicyFor(settings, !!viewer.userInitiated)
  const untrustedOk = policy !== 'never'
  const trustedFirst = policy !== 'allow'
  const usenetOn = settings.usenet?.enabled === true
  const preferDelivery = settings.usenet?.preferDelivery || 'auto'
  const sizePref = settings.size || null
  const episodeMinutes = episodeMinutesOf(file)
  const media = { format: targetMeta.format || null, episodes: targetMeta.episodes || null }
  const lastUsedKey = foldGroupFamily(viewer.lastUsed?.group || '')
  const lastUsedLine = viewer.lastUsed && (viewer.lastUsed.resolution || viewer.lastUsed.bytesPerEpisode)
    ? { resolution: viewer.lastUsed.resolution ? String(viewer.lastUsed.resolution) : null, bytesPerEpisode: viewer.lastUsed.bytesPerEpisode || null }
    : null
  const pinnedGroupKey = foldGroupFamily(settings.show?.autoGrabGroup || '')
  // Strict single-group lock (e.g. "Download entire anime" / "Download missing" multi-episode run):
  // when set, never jump to another group on the user's behalf.
  const strictGroupKey = typeof viewer.strictGroup === 'string' && viewer.strictGroup.trim()
    ? foldGroupFamily(viewer.strictGroup)
    : (viewer.strictGroup ? (lastUsedKey || pinnedGroupKey) : '')
  // "Always wait" (groupPriority: 'ladder') for unattended AutoGrab: only listed preferred groups (or the show's
  // pinned autoGrabGroup) are admissible, unlocking one rung every `groupLadderStepMins` after broadcast.
  const ladderGroups = !viewer.userInitiated && settings.groupPriority === 'ladder' && Array.isArray(settings.groups)
    ? settings.groups.map((g) => foldGroupFamily(g)).filter(Boolean)
    : []
  const ladderActive = ladderGroups.length > 0
  const nowMs = Number(viewer.now) || Date.now()
  const airedAtMs = Number(viewer.airedAt ?? targetMeta.airedAt ?? file.airedAt) || 0
  const ladderStepMins = Math.max(1, Number(settings.groupLadderStepMins) || 180)
  const maxLadderRung = !ladderActive
    ? Infinity
    : (airedAtMs > 0
        ? (nowMs >= airedAtMs ? Math.min(ladderGroups.length - 1, Math.floor((nowMs - airedAtMs) / (ladderStepMins * 60_000))) : 0)
        : ladderGroups.length - 1)
  const ladderRungOf = (gFold) => {
    if (!ladderActive) return 0
    if (pinnedGroupKey && gFold === pinnedGroupKey) return -1
    const idx = gFold ? ladderGroups.indexOf(gFold) : -1
    return idx >= 0 && idx <= maxLadderRung ? idx : null
  }
  const groupGateRejects = (gFold) => {
    if (strictGroupKey && gFold !== strictGroupKey) return true
    if (ladderActive && ladderRungOf(gFold) === null) return true
    return false
  }
  const privateHashes = new Set([
    ...(file.answer?.privatelyAvailable || []).map((p) => hashOf(p)),
    ...releases.filter((r) => r?.wideSection === 'private' || r?.private === true).map((r) => hashOf(r))
  ].filter(Boolean))

  const hdReading = episodeUpscaleReading(releases.length ? releases : rawDownloadRows)
  let hadGroupRejected = false

  // Check available Usenet posts (answer.usenetAnswer, outside.usenet, or releases nzb rows), ranked rather than raw-first.
  const usenetPosts = []
  const seenNzb = new Set()
  const postKeyOf = (p) => (p?.nzb?.indexer && p.nzb.id ? `${p.nzb.indexer}:${p.nzb.id}` : String(p?.key || p?.guid || ''))
  const listedPosts = new Map(releases.filter((r) => r?.kind === 'nzb').map((r) => [postKeyOf(r), r]))
  const addPost = (p) => {
    if (!p || typeof p !== 'object') return
    const idKey = postKeyOf(p)
    if (!idKey || seenNzb.has(idKey)) return
    seenNzb.add(idKey)
    if (excludedNzb.has(postName(idKey))) return
    const ph = hashOf(p)
    // The same rule as a torrent's, by what the post says of itself and what the list says of it. (Its hash is its source torrent's:
    // that one being tried already says nothing of the post.)
    const listed = listedPosts.get(idKey) || null
    const isProven = [p, listed].some((one) => [one?.nzbSelectedFiles, one?.files].some((f) => Array.isArray(f) && f.length > 0))
    const refused = [p, listed].some((one) => refusedByItself(one, { existence: file.existence, target: targetMeta, isProven, allowRemake: settings.allowRemake }) || isForeignRow(one))
    if (refused || (ph && file.existence?.[ph] === 'deleted')) return
    if (isBlockedAdult(p)) return
    const group = groupOf(p)
    const gFold = foldGroupFamily(group)
    const gExact = foldGroup(group)
    if (gExact && blacklist.has(gExact)) return
    if (groupGateRejects(gFold)) { hadGroupRejected = true; return }
    const trust = effectiveTrust(p, file, trustedGroups)
    if (!untrustedOk && !trust.trusted) return
    const files = Array.isArray(p.nzbSelectedFiles) ? p.nzbSelectedFiles : Array.isArray(p.files) ? p.files : []
    if (findDangerousTorrentFiles(files.map((f) => (typeof f === 'string' ? f : f?.path)).filter(Boolean)).length) return
    const parsed = p.judged?.parseObject || p.parseObject || null
    const lineRow = {
      title: p.title || p.name,
      parseObject: parsed,
      size: p.size,
      sizeIsPerFile: p.sizeIsPerFile,
      episodesCovered: modalPackSpan(p, media)
    }
    const bpe = bytesPerEpisode(lineRow)
    const rowSizeBand = sizeBand(bpe, episodeMinutes, 'megabytes')
    const sizeRank = sizePref && SIZE_BAND_NAMES.includes(sizePref) ? sizeBandRank(rowSizeBand, sizePref) : 0
    const resRung = rowResolutionRung(p, wanted, hdReading)
    const entry = {
      row: p,
      files,
      trust,
      trusted: trust.trusted,
      trustedBy: trust.trustedBy,
      group,
      groupFolded: gFold,
      ladderRung: ladderRungOf(gFold) ?? 0,
      isFansub: isFansubRow(p),
      standing: standingOf(p),
      weakSwarm: 0,
      wrongSeason: contradictsSeason(p, targetMeta) ? 1 : 0,
      resRung,
      bpe,
      sizeRank,
      seeders: null,
      alive: 1,
      version: releaseVersionOf(p.title || p.name, parsed),
      uploadedMs: Date.parse(String(p.uploaded || '')) || 0,
      uncensoredSource: false,
      lineRow,
      score: { total: 0, rows: [] }
    }
    entry.score = modalScoreOf(entry, { settings, wanted, media, episodeMinutes })
    usenetPosts.push(entry)
  }
  if (file.answer?.usenetAnswer) addPost({ ...file.answer.usenetAnswer, kind: 'nzb' })
  for (const u of file.outside?.usenet || []) addPost({ ...u, kind: 'nzb' })
  for (const r of releases) if (r?.kind === 'nzb') addPost(r)

  const candidates = []
  let hadDeadOnly = false

  for (let i = 0; i < rawDownloadRows.length; i++) {
    const raw = rawDownloadRows[i]
    if (!raw || typeof raw !== 'object' || raw.kind === 'nzb') continue
    if (isBlockedAdult(raw)) continue
    const h = hashOf(raw)
    if (!h) continue
    if (excluded.has(h)) continue
    if (privateHashes.has(h)) continue

    const rel = releaseByHash.get(h) || null
    // (Only a release whose files were read and hold the episode gets past the proof below, so the season in its name only orders it.)
    if ([raw, rel].some((one) => refusedByItself(one, { existence: file.existence, target: targetMeta, isProven: true, allowRemake: settings.allowRemake }))) continue
    if (isForeignRow(rel)) continue

    const merged = rel
      ? {
          ...raw,
          ...rel,
          hash: h,
          parseObject: rel.judged?.parseObject || rel.parseObject || raw.parseObject || null,
          seadex: !!(rel.seadex || raw.seadex),
          seadexBest: !!(rel.seadexBest || raw.seadexBest)
        }
      : { ...raw, hash: h }
    const group = groupOf(merged)
    const groupFolded = foldGroupFamily(group)
    const groupExact = foldGroup(group)
    if (groupExact && blacklist.has(groupExact)) continue
    if (groupGateRejects(groupFolded)) { hadGroupRejected = true; continue }

    const trust = effectiveTrust(merged, file, trustedGroups)
    if (!untrustedOk && !trust.trusted) continue

    const fact = file.facts?.[h] || null
    if (Array.isArray(fact?.dangerousFiles) && fact.dangerousFiles.length > 0) continue

    // Swarm status from file.facts[h] (falls back to row seeders when fact.swarm is absent),
    // then overlaid with fresh native `TORRENT.scrape` checks (`viewer.seederChecks`).
    const swarm = fact?.swarm && typeof fact.swarm === 'object' ? fact.swarm : null
    let seeders = null
    let measuredZero = false
    if (swarm) {
      measuredZero = swarm.status === 'measured_zero' || swarm.ownTrackerZero === true
      if (measuredZero) {
        seeders = 0
      } else if (swarm.status === 'measurement_missing' || swarm.status === 'unmeasured' || swarm.status === 'scrape_failed') {
        seeders = null
      } else {
        const s = Number.isSafeInteger(fact?.tracker?.seeders)
          ? fact.tracker.seeders
          : (Number.isSafeInteger(fact?.seeders)
            ? fact.seeders
            : (Number.isSafeInteger(rel?.seeders) ? rel.seeders : (Number.isSafeInteger(raw?.seeders) ? raw.seeders : null)))
        seeders = s != null && s > 0 ? s : null
      }
    } else {
      seeders = Number.isSafeInteger(fact?.seeders)
        ? fact.seeders
        : (Number.isSafeInteger(rel?.seeders) ? rel.seeders : (Number.isSafeInteger(raw?.seeders) ? raw.seeders : null))
      measuredZero = seeders === 0
    }
    if (viewer.seederChecks && Object.keys(viewer.seederChecks).length) {
      const probe = { hash: h, seeders }
      applySeederCheck(probe, viewer.seederChecks, nowMs)
      if (Number.isSafeInteger(probe.seeders)) {
        seeders = probe.seeders
        measuredZero = seeders === 0
      }
    }
    if (measuredZero) { hadDeadOnly = true; continue }

    // Proof verification from file.proofs (never guesses without proof!).
    const proof = proofForHash(file, h, episode, rel)
    if (!proof.verified || proof.privateOnly) continue
    const filePaths = proof.files.map((f) => (typeof f === 'string' ? f : f?.path)).filter(Boolean)
    if (findDangerousTorrentFiles(filePaths).length > 0) continue

    const parsed = rel?.judged?.parseObject || merged.parseObject || null
    const lineRow = {
      title: merged.title || merged.name,
      parseObject: parsed,
      size: merged.size,
      sizeIsPerFile: merged.sizeIsPerFile,
      episodesCovered: modalPackSpan(merged, media)
    }
    const bpe = bytesPerEpisode(lineRow)
    const rowSizeBand = sizeBand(bpe, episodeMinutes, 'megabytes')
    const sizeRank = sizePref && SIZE_BAND_NAMES.includes(sizePref) ? sizeBandRank(rowSizeBand, sizePref) : 0
    const overSize = isOverSizeBand(lineRow, sizePref, episodeMinutes)
    const resRung = rowResolutionRung(merged, wanted, hdReading)
    const entry = {
      index: i,
      row: merged,
      rel,
      hash: h,
      seeders,
      alive: 1,
      group,
      groupFolded,
      ladderRung: ladderRungOf(groupFolded) ?? 0,
      trusted: trust.trusted,
      trustedBy: trust.trustedBy,
      isFansub: isFansubRow(merged),
      standing: standingOf(merged),
      weakSwarm: seeders != null && seeders >= 1 && seeders <= WEAK_SWARM_MAX_SEEDERS ? 1 : 0,
      wrongSeason: contradictsSeason(merged, targetMeta) ? 1 : 0,
      resRung,
      bpe,
      sizeRank,
      overSize,
      version: releaseVersionOf(merged.title || merged.name, parsed),
      uploadedMs: Date.parse(String(merged.uploaded || fact?.uploaded || '')) || 0,
      uncensoredSource: false,
      lineRow,
      proofFiles: proof.files,
      score: { total: 0, rows: [] }
    }
    entry.score = modalScoreOf(entry, { settings, wanted, media, episodeMinutes })
    candidates.push(entry)
  }

  const sortRanked = (list, hasHealthy) => {
    const cmpCtx = {
      settings,
      wanted,
      media,
      episode,
      episodeMinutes,
      untrustedPolicy: policy,
      trustedFirst,
      hasHealthy,
      lastUsedKey,
      lastUsedLine,
      preferredKey: pinnedGroupKey,
      lastSelected: ''
    }
    list.sort((a, b) => {
      // 0. Ladder rung priority when "Always wait" is active
      if (ladderActive && a.ladderRung !== b.ladderRung) return a.ladderRung - b.ladderRung
      // 1. Target season contradiction
      if (a.wrongSeason !== b.wrongSeason) return a.wrongSeason - b.wrongSeason
      // 2. Resolution rung (wanted resolution / native SD on upscale show)
      if (a.resRung !== b.resRung) return b.resRung - a.resRung
      // 3. Continuity: lastUsed group + release line
      if (lastUsedKey) {
        const la = a.groupFolded === lastUsedKey ? 1 : 0
        const lb = b.groupFolded === lastUsedKey ? 1 : 0
        if (la !== lb) return lb - la
        if (la && lastUsedLine) {
          const ca = lineContinuityRank(a.lineRow, lastUsedLine, episodeMinutes)
          const cb = lineContinuityRank(b.lineRow, lastUsedLine, episodeMinutes)
          if (ca !== cb) return ca - cb
        }
      }
      // 4. Size preference (sortEngine.js:962-1036: in-band closest-to-ceiling standard > mini > tiny,
      //    unknown behind measured in-band, overflow closest-first with smallest-overshoot when oversized)
      if (sizePref && SIZE_BAND_NAMES.includes(sizePref)) {
        if (a.sizeRank !== b.sizeRank) return a.sizeRank - b.sizeRank
        if (a.sizeRank > SIZE_BAND_NAMES.length) {
          const sa = a.row?.revisedAway === true ? 1 : 0
          const sb = b.row?.revisedAway === true ? 1 : 0
          if (sa !== sb) return sa - sb
          const bytes = a.bpe - b.bpe
          if (bytes) return bytes
        }
      }
      // 5. Trusted first (under 'last')
      if (trustedFirst && a.trusted !== b.trusted) return (b.trusted ? 1 : 0) - (a.trusted ? 1 : 0)
      // 6. SeaDex curated (under 'allow', 1-2 seeder curated best gives way to healthy)
      const sa = curatedRankOf(a, policy, hasHealthy)
      const sb = curatedRankOf(b, policy, hasHealthy)
      if (sa !== sb) return sb - sa
      // 7. Pinned group
      if (pinnedGroupKey) {
        const pa = a.groupFolded === pinnedGroupKey ? 1 : 0
        const pb = b.groupFolded === pinnedGroupKey ? 1 : 0
        if (pa !== pb) return pb - pa
      }
      // 8. Remaining comparator (standing, weak swarm, quality score, date, seeders)
      return compareListEntries(a, b, cmpCtx)
    })
  }
  // A group's newest version stands for the older ones, as in the window's list.
  const posts = filterSupersededRevisions(usenetPosts).visible
  const torrents = filterSupersededRevisions(candidates).visible
  sortRanked(posts, true)
  sortRanked(torrents, torrents.some((c) => c.seeders == null || c.seeders >= 4))
  const win = torrents[0] || null
  // A dub-only post never takes the place of a subtitled release for a viewer who wants the original sound.
  const wantsDub = settings.preferDubs === true || String(settings.audioLanguage || '').toLowerCase() === 'eng'
  const isDubOnlyEntry = (e) => isDubOnly(e.row.title || e.row.name)
  const subbedPost = posts.find((p) => wantsDub || !isDubOnlyEntry(p)) || null
  const post = subbedPost || (!win || isDubOnlyEntry(win) ? posts[0] : null) || null

  // Prefer Usenet when viewer explicitly chose preferDelivery === 'usenet' and Usenet is enabled.
  if (usenetOn && preferDelivery === 'usenet' && post) {
    return {
      pick: null,
      pickRow: post.row,
      pickFiles: post.files,
      rows: rawDownloadRows,
      usenetHeld: false
    }
  }

  if (win) {
    // Under 'auto' delivery with Usenet enabled: if the best torrent has a weak swarm (<=2 seeders) and a Usenet post exists, take Usenet.
    if (usenetOn && preferDelivery === 'auto' && win.seeders != null && win.seeders <= 2 && post) {
      return { pick: null, pickRow: post.row, pickFiles: post.files, rows: rawDownloadRows, usenetHeld: false }
    }
    return {
      pick: win.index,
      pickRow: win.rel || win.row,
      pickFiles: win.proofFiles,
      rows: rawDownloadRows,
      usenetHeld: false
    }
  }

  // No torrent candidate delivered: check Usenet fallback.
  if (post) {
    if (usenetOn) return { pick: null, pickRow: post.row, pickFiles: post.files, rows: rawDownloadRows, usenetHeld: false }
    // Usenet off but a Usenet post exists: signal usenetHeld so AutoGrab records 'usenet_not_ready'.
    return {
      pick: null,
      reason: hadDeadOnly ? 'no_seeders' : 'no_match',
      usenetHeld: true,
      rows: rawDownloadRows
    }
  }

  // Nothing deliverable: check if group gating held everything back, or if only foreign releases exist.
  if (hadGroupRejected) {
    return {
      pick: null,
      reason: 'wrong_group',
      usenetHeld: false,
      rows: rawDownloadRows
    }
  }
  const hasForeign = releases.some((r) => !isBlockedAdult(r) && (r?.language?.foreign === true || r?.wideSection === 'foreign'))
  const reason = hasForeign ? 'foreign_only' : (hadDeadOnly ? 'no_seeders' : (file.answer?.reason || 'no_match'))
  return {
    pick: null,
    reason,
    usenetHeld: false,
    ...(file.answer?.words?.detail ? { detail: file.answer.words.detail } : {}),
    rows: rawDownloadRows
  }
}
