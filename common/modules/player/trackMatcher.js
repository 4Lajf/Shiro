import { matchPhrase, capitalize } from '@/modules/util.js'

// Maps ISO 639-1 / 639-2/T / 639-2/B codes to Shiru's canonical Settings language values.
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

const SIGNS_ONLY_RX = /\b(signs?(?:\s*[&/+]\s*songs?)?|songs?\s*only|forced|op\s*\/?\s*ed)\b/i

/**
 * Normalize a language tag (e.g. `en-US`, `ja`, `deu`, `eng`) to Shiru's canonical 3-letter code.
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
      selected: !!raw.selected
    }
    result[type].push(track)
  }
  return result
}

/**
 * Normalize raw `mpv` `chapter-list` (`[{ title, time }]` in seconds) into Shiru `Chapters` ms intervals.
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
 * Format a subtitle track key compatible with Shiru's `lastSubtitle` per-show history cache.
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
  if (typeof lastSubtitle === 'string' && lastSubtitle.trim()) {
    const target = lastSubtitle.trim().toLowerCase()
    let fuzzyId = null
    for (const track of subTracks) {
      const candidates = [
        formatRememberedSubtitleKey(track, subTracks),
        (track.lang || '') + (track.title ? ` - ${track.title}` : ''),
        track.title || '',
        track.lang || ''
      ].filter(Boolean)
      for (const cand of candidates) {
        if (cand.toLowerCase() === target) return track.id
        if (fuzzyId == null && matchPhrase(target, cand, cand.length > 10 ? 3 : 2, true)) {
          fuzzyId = track.id
        }
      }
    }
    if (fuzzyId != null) return fuzzyId
  }

  const want = normalizeLanguageCode(preferredLang)
  if (!want) return 'no'

  const scoreTrack = (track) => {
    let score = 0
    const norm = normalizeLanguageCode(track.lang)
    const titleLower = String(track.title || '').toLowerCase()
    if (norm === want) score += 100
    else if (want === 'lat' && (norm === 'spa' && /lat|es-419|latin/i.test(track.lang + ' ' + track.title))) score += 100
    else if (titleLower.includes(want)) score += 60
    else if (norm === 'eng') score += 30
    else if (!norm) score += 15

    // Prefer full dialogue subtitles over Signs & Songs or forced-only tracks.
    if (track.isForced || SIGNS_ONLY_RX.test(track.title || '')) score -= 40
    if (/full|dialogue|dialog|complete|main/i.test(track.title || '')) score += 15
    if (track.isDefault) score += 10
    if (track.isExternal) score += 5
    return score
  }

  const ranked = [...subTracks].sort((a, b) => scoreTrack(b) - scoreTrack(a))
  return ranked[0]?.id ?? null
}
