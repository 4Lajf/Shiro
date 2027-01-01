import { matchPhrase, capitalize } from '@/modules/util.js'

// Maps ISO 639-1 / 639-2/T / 639-2/B codes to Shiro's canonical Settings language values.
const LANG_ALIASES = Object.freeze({
  en: 'eng',
  eng: 'eng',
  english: 'eng',
  ja: 'jpn',
  jp: 'jpn',
  jpn: 'jpn',
  japanese: 'jpn',
  zh: 'chi',
  zho: 'chi',
  chi: 'chi',
  cmn: 'chi',
  chinese: 'chi',
  pt: 'por',
  por: 'por',
  portuguese: 'por',
  es: 'spa',
  spa: 'spa',
  spanish: 'spa',
  lat: 'lat',
  de: 'ger',
  deu: 'ger',
  ger: 'ger',
  german: 'ger',
  pl: 'pol',
  pol: 'pol',
  polish: 'pol',
  cs: 'cze',
  ces: 'cze',
  cze: 'cze',
  czech: 'cze',
  da: 'dan',
  dan: 'dan',
  danish: 'dan',
  el: 'gre',
  ell: 'gre',
  gre: 'gre',
  greek: 'gre',
  fi: 'fin',
  fin: 'fin',
  finnish: 'fin',
  fr: 'fre',
  fra: 'fre',
  fre: 'fre',
  french: 'fre',
  hu: 'hun',
  hun: 'hun',
  hungarian: 'hun',
  it: 'ita',
  ita: 'ita',
  italian: 'ita',
  ko: 'kor',
  kor: 'kor',
  korean: 'kor',
  nl: 'dut',
  nld: 'dut',
  dut: 'dut',
  dutch: 'dut',
  no: 'nor',
  nob: 'nor',
  nno: 'nor',
  nor: 'nor',
  norwegian: 'nor',
  ro: 'rum',
  ron: 'rum',
  rum: 'rum',
  romanian: 'rum',
  ru: 'rus',
  rus: 'rus',
  russian: 'rus',
  sk: 'slo',
  slk: 'slo',
  slo: 'slo',
  slovak: 'slo',
  sv: 'swe',
  swe: 'swe',
  swedish: 'swe',
  ar: 'ara',
  ara: 'ara',
  arabic: 'ara',
  id: 'idn',
  ind: 'idn',
  idn: 'idn',
  indonesian: 'idn'
})

const FULL_SUBTITLES_RX = /full|dialogue|dialog|complete|main/i
const SIGNS_ONLY_RX = /\b(signs?(?:\s*[&/+]\s*songs?)?|songs?\s*only|forced|op\s*\/?\s*ed)\b/i

/** The two kinds of a language that are not one for a viewer, as a track's code or its title says them. @type {Record<string, Record<string, RegExp>>} */
const LANGUAGE_KINDS = Object.freeze({
  spa: { american: /\blat(?:in\w*|am)?\b|(?:^|[^\d])419\b|\bes[- ](?:la|mx)\b|mexic/i, european: /castil|castell|european|\bspain\b|espa[nñ]a\b|\bes[- ]es\b/i },
  por: { american: /bra[sz]il|\bpt[- ]?br\b/i, european: /portugal|european|iberian|\bpt[- ]?pt\b/i },
  chi: { simplified: /simplified|\bhans\b|\bchs\b|\bsc\b|\bzh[- ](?:cn|sg)\b|[简簡]/i, traditional: /traditional|\bhant\b|\bcht\b|\btc\b|\bzh[- ](?:tw|hk|mo)\b|繁/i }
})

/** Which kind of its language this is; '' when it says none, or both. @param {string} base @param {string} text @returns {string} */
function languageKind (base, text) {
  const said = Object.entries(LANGUAGE_KINDS[base === 'lat' ? 'spa' : base] || {}).filter(([, rx]) => rx.test(text.replace(/_/g, ' ')))
  return said.length === 1 ? said[0][0] : ''
}

/** The Spanish that the Settings language stands for. @param {string} code */
const kindOfSetting = (code) => code === 'lat' ? 'american' : code === 'spa' ? 'european' : ''

/**
 * Normalize a language tag (e.g. `en-US`, `ja`, `deu`, `eng`) to Shiro's canonical 3-letter code.
 * @param {string | null | undefined} raw
 * @returns {string}
 */
export function normalizeLanguageCode (raw) {
  const text = String(raw ?? '').trim().toLowerCase()
  if (!text || text === 'und' || text === 'unk') return ''
  if (LANG_ALIASES[text]) return LANG_ALIASES[text]
  const base = text.split(/[-_]/)[0]
  if (LANG_ALIASES[base]) return LANG_ALIASES[base]
  return text
}

/**
 * Normalize raw `mpv` `track-list` array into grouped `PlayerTrack` arrays.
 * @param {Array<any> | null | undefined} rawList
 * @returns {{ video: Array<any>, audio: Array<any>, sub: Array<any> }}
 */
export function normalizeMpvTrackList (rawList) {
  const result = { video: [], audio: [], sub: [] }
  if (!Array.isArray(rawList)) return result
  for (const raw of rawList) {
    if (!raw || typeof raw !== 'object') continue
    const type = raw.type === 'video' || raw.type === 'audio' || raw.type === 'sub' ? raw.type : null
    if (!type) continue
    // Skip embedded cover-art MJPEG/PNG streams that mpv exposes as video tracks with `image: true` / `albumart: true`.
    if (type === 'video' && (raw.image || raw.albumart)) continue
    const id = Number(raw.id)
    if (!Number.isFinite(id) || id <= 0) continue
    const lang = String(raw.lang || '').trim()
    const title = String(raw.title || '').trim()
    const codec = String(raw.codec || '').trim()
    const track = {
      id,
      type,
      lang,
      language: lang,
      title,
      name: title,
      label: title,
      codec,
      ...(type === 'audio' ? {
        channels: String(raw['demux-channels'] || '').trim(),
        channelCount: Number(raw['demux-channel-count']) || 0
      } : {}),
      isDefault: !!raw.default,
      isForced: !!raw.forced,
      isExternal: !!raw.external,
      externalFilename: typeof raw['external-filename'] === 'string' ? raw['external-filename'] : '',
      mainSelection: raw['main-selection'] != null ? Number(raw['main-selection']) : null,
      selected: !!raw.selected
    }
    result[type].push(track)
  }
  return result
}

/**
 * Normalize raw `mpv` `chapter-list` (`[{ title, time }]` in seconds) into Shiro `Chapters` ms intervals.
 * @param {Array<{ title?: string, time?: number }> | null | undefined} rawChapters
 * @param {number} [durationSec]
 * @returns {Array<{ start: number, end: number, text: string }>}
 */
export function normalizeMpvChapterList (rawChapters, durationSec = 0) {
  if (!Array.isArray(rawChapters) || !rawChapters.length) return []
  const cleaned = rawChapters
    .map((ch, idx) => ({
      time: Number(ch?.time),
      text: String(ch?.title || '').trim() || `Chapter ${idx + 1}`
    }))
    .filter((ch) => Number.isFinite(ch.time) && ch.time >= 0)
    .sort((a, b) => a.time - b.time)
  if (!cleaned.length) return []
  const totalMs = Number.isFinite(durationSec) && durationSec > 0
    ? Math.round(durationSec * 1000)
    : Math.round((cleaned[cleaned.length - 1].time + 1) * 1000)
  return cleaned.map((ch, idx) => {
    const start = Math.round(ch.time * 1000)
    const next = cleaned[idx + 1]
    const end = next ? Math.round(next.time * 1000) : Math.max(start, totalMs)
    return { start, end, text: ch.text }
  })
}

/**
 * Format an audio track key for per-show `lastAudio` memory (e.g. `ENG (English Dub)` or `JPN`).
 * @param {any} track
 * @returns {string}
 */
export function formatRememberedAudioKey (track) {
  if (!track) return ''
  const base = normalizeLanguageCode(track.lang) || String(track.lang || track.codec || 'AUD').toLowerCase()
  const title = String(track.title || '').trim()
  return title ? `${base}:${title.toLowerCase()}` : base
}

/**
 * Pick the preferred audio track ID honoring per-show `lastAudio` first, then Settings `audioLanguage`
 * (falling back to Japanese). Returns `null` if no switch is needed (e.g. <= 1 tracks).
 * @param {Array<any>} audioTracks
 * @param {string} preferredLang
 * @param {string | null} [lastAudio]
 * @returns {number | null}
 */
export function pickPreferredAudioTrack (audioTracks, preferredLang, lastAudio = null) {
  if (!Array.isArray(audioTracks) || audioTracks.length <= 1) return null
  if (typeof lastAudio === 'string' && lastAudio.trim()) {
    const target = lastAudio.trim().toLowerCase()
    const exact = audioTracks.find((t) => formatRememberedAudioKey(t) === target)
    if (exact) return exact.id
    const targetLang = target.split(':')[0]
    if (targetLang) {
      const byLang = audioTracks.find((t) => normalizeLanguageCode(t.lang) === targetLang)
      if (byLang) return byLang.id
    }
  }
  const want = normalizeLanguageCode(preferredLang)
  if (want) {
    const preferred = audioTracks.find((t) => normalizeLanguageCode(t.lang) === want)
    if (preferred) return preferred.id
  }
  const japanese = audioTracks.find((t) => normalizeLanguageCode(t.lang) === 'jpn')
  if (japanese) return japanese.id
  return null
}

/**
 * Format a subtitle track key compatible with Shiro's `lastSubtitle` per-show history cache.
 * @param {any} track
 * @param {Array<any>} allSubTracks
 * @returns {string}
 */
export function formatRememberedSubtitleKey (track, allSubTracks = []) {
  if (!track) return 'OFF'
  const hasEng = (allSubTracks || []).some((h) => {
    const c = normalizeLanguageCode(h?.lang)
    return c === 'eng'
  })
  const base = track.lang
    ? String(track.lang).toUpperCase()
    : (!hasEng ? 'ENG' : String(track.codec || 'SUB').toUpperCase())
  return base + (track.title ? ` (${capitalize(track.title)})` : '')
}

/** A remembered subtitle or a track's own key, as its language (its codec where it has none) and its title. @param {string} key */
function subtitleKeyParts (key) {
  const [, base, title = ''] = String(key).trim().toLowerCase().match(/^(.*?)(?: \((.*)\))?$/s) || [null, '', '']
  return { code: base, base: normalizeLanguageCode(base) || base, title }
}

/** Only the signs, the songs or what is said in another language. "Full + Signs" has the dialogue too. @param {any} track */
const isSignsOnly = (track) => Boolean(track.isForced || (SIGNS_ONLY_RX.test(track.title || '') && !/full|dialog/i.test(track.title || '')))

/**
 * The track nearest to a remembered choice: in its language, with the dialogue unless signs were chosen, of the same kind of that language
 * (Latin American or European Spanish), then by its title. Where the choice said no kind, the Settings language decides between equals.
 * @param {Array<any>} subTracks @param {string} remembered @param {string} setting the Settings language
 * @returns {any} null when none is in that language
 */
function nearestToRemembered (subTracks, remembered, setting) {
  const target = remembered.trim().toLowerCase()
  const wanted = subtitleKeyParts(target)
  const wantsSigns = SIGNS_ONLY_RX.test(wanted.title) && !/full|dialog/i.test(wanted.title)
  const wantedKind = languageKind(wanted.base, target)
  const settingKind = wanted.base === 'spa' ? kindOfSetting(setting) : ''
  let best = null
  for (const track of subTracks) {
    const own = subtitleKeyParts(formatRememberedSubtitleKey(track, subTracks))
    const isNamed = [(track.lang || '') + (track.title ? ` - ${track.title}` : ''), track.title || ''].some((name) => name && name.toLowerCase() === target)
    // A language is the same or another one: "por" and "pol" are one letter apart. Only titles are compared loosely.
    if (own.base !== wanted.base && !isNamed) continue
    const isLike = own.title.length > 3 && matchPhrase(wanted.title, own.title, own.title.length > 10 ? 3 : 2, true)
    const kind = languageKind(own.base, `${track.lang || ''} ${track.title || ''}`)
    const score = (isSignsOnly(track) === wantsSigns ? 200 : 0) +
      (kind && wantedKind ? (kind === wantedKind ? 50 : -50) : kind && settingKind ? (kind === settingKind ? 5 : -5) : 0) +
      (isNamed || own.title === wanted.title ? 40 : isLike ? 20 : 0) +
      (own.code === wanted.code ? 10 : 0) + // the same Spanish of two
      (FULL_SUBTITLES_RX.test(track.title || '') ? 2 : 0) + (track.isDefault ? 1 : 0)
    if (!best || score > best.score) best = { track, score }
  }
  return best?.track || null
}

/**
 * Pick the preferred subtitle track ID (`number` or `'no'`), honoring per-show `lastSubtitle` first,
 * then Settings `subtitleLanguage` (preferring full dialogue tracks over Signs/Songs/forced tracks).
 * @param {Array<any>} subTracks
 * @param {{ lastSubtitle?: string | null, preferredLang?: string | null }} opts
 * @returns {number | 'no' | null}
 */
export function pickPreferredSubtitleTrack (subTracks, { lastSubtitle = null, preferredLang = 'eng' } = {}) {
  if (!Array.isArray(subTracks) || !subTracks.length) return null

  if (lastSubtitle === 'OFF') return 'no'
  const want = normalizeLanguageCode(preferredLang)
  if (typeof lastSubtitle === 'string' && lastSubtitle.trim()) {
    const nearest = nearestToRemembered(subTracks, lastSubtitle, want)
    if (nearest) return nearest.id
  }

  if (!want) return 'no'

  const scoreTrack = (track) => {
    let score = 0
    const norm = normalizeLanguageCode(track.lang)
    const titleLower = String(track.title || '').toLowerCase()
    const kind = norm === 'spa' ? languageKind(norm, `${track.lang} ${titleLower}`) : ''
    if (norm === want) score += want === 'spa' && kind === 'american' ? 80 : 100
    else if (want === 'lat' && kind === 'american') score += 100
    else if (titleLower.includes(want)) score += 60
    else if (norm === 'eng') score += 30
    else if (!norm) score += 15

    // Prefer full dialogue subtitles over Signs & Songs or forced-only tracks.
    if (isSignsOnly(track)) score -= 40
    if (FULL_SUBTITLES_RX.test(track.title || '')) score += 15
    if (track.isDefault) score += 10
    if (track.isExternal) score += 5
    return score
  }

  const ranked = [...subTracks].sort((a, b) => scoreTrack(b) - scoreTrack(a))
  return ranked[0]?.id ?? null
}
