/**
 * Detects short romaji nicknames/abbreviations in an anime's AniList synonyms (e.g. "Daiseijo", "KonoSuba",
 * "TenSura", "DanMachi", "Roshidere", "Kaguya-sama") and splits synonyms cleanly without duplicating the
 * show's main titles or repeating promoted short synonyms under "More details".
 */

const ALLOWED_CHARS = /^[A-Za-z0-9āīūēōĀĪŪĒŌâîûêôÂÎÛÊÔ\s\-'’:.!?]+$/
const HAS_LETTER = /[A-Za-zāīūēōĀĪŪĒŌâîûêôÂÎÛÊÔ]/
const MAX_LENGTH = 18
const MIN_LENGTH = 3
const MAX_PROMOTED = 3

const HONORIFICS = new Set(['san', 'chan', 'kun', 'sama', 'sensei', 'senpai', 'dono', 'tan'])
const PARTICLES = new Set(['no', 'ni', 'wa', 'wo', 'ga', 'to', 'de', 'e', 'mo', 'ka', 'na'])

// Hepburn + Kunrei-zi Japanese mora grammar (excludes si/ti/tu/di/du/hu/fa/fi/fe/fo/wi/we and l/q/v/x/c
// to avoid matching ordinary English words like "Time", "Site", "Fate", "Movie", "Solo", "Code").
const MORA_WORD = /^(?:(?:k(?=k)|s(?=s)|t(?=t|ch)|c(?=ch)|p(?=p))?(?:(?:ky|gy|sh|sy|zy|ch|ty|ny|hy|by|py|my|ry|jy)[auo]|(?:sh|ch|j)[ie]|ts[uaeo]|dzu|fu|zi|w[ao]|y[auo]|[kgnhbpmr][aiueo]|[sztd][aeo]|[sz]u|j[auo]|da|[aiueo])|n(?:'|(?![aiueoy]))|m(?=[bpm]))+$/

// Common English words & release terms that happen to obey Japanese mora phonotactics.
const ENGLISH_WORDS = new Set([
  'a', 'an', 'in', 'on', 'no', 'go', 'do', 'to', 'so', 'me', 'be', 'he', 'we',
  'man', 'men', 'son', 'sun', 'run', 'fun', 'one', 'ten', 'pen', 'pin', 'ban', 'pan', 'ran', 'tan',
  'hero', 'zero', 'game', 'name', 'home', 'bone', 'zone', 'tone', 'none', 'done', 'gone', 'more', 'here',
  'make', 'take', 'wake', 'bake', 'hate', 'date', 'gate', 'mate', 'rate', 'base', 'rose', 'nose', 'pose',
  'note', 'hope', 'rope', 'poke', 'joke', 'woke', 'hide', 'ride', 'bite', 'kite', 'mite', 'nine', 'mine',
  'pine', 'hire', 'pure', 'sure', 'rude', 'nude', 'muse', 'page', 'rage', 'sage', 'mage', 'gaze', 'maze',
  'haze', 'daze', 'june', 'rune', 'bane', 'sane', 'mane', 'tame', 'same', 'mode', 'node', 'made', 'fade',
  'season', 'reason', 'demon', 'woman', 'baron', 'baton', 'banana', 'arena', 'opera', 'monsoon', 'memo',
  'mega', 'mini', 'meta', 'beta', 'mama', 'papa', 'anime', 'manga', 'ova', 'ona', 'tv', 'movie', 'series',
  'part', 'stage', 'final', 'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'her', 'was', 'our',
  'out', 'has', 'him', 'his', 'how', 'may', 'new', 'now', 'old', 'see', 'two', 'who'
])

/** @param {string} value */
function foldMacrons (value) {
  return value
    .replace(/[āâ]/g, 'a')
    .replace(/[īî]/g, 'i')
    .replace(/[ūû]/g, 'u')
    .replace(/[ēê]/g, 'e')
    .replace(/[ōô]/g, 'o')
    .replace(/’/g, "'")
}

/** @param {string} value */
function titleKey (value) {
  return foldMacrons(String(value || '').trim().toLowerCase())
    .replace(/[.!?]+$/g, '')
    .replace(/\s+/g, ' ')
}

/** @param {string} value */
function dedupeKey (value) {
  const trimmed = String(value || '').trim()
  if (ALLOWED_CHARS.test(trimmed)) {
    return foldMacrons(trimmed.toLowerCase()).replace(/[^a-z0-9]/g, '')
  }
  return trimmed.toLowerCase().replace(/\s+/g, ' ')
}

/** @param {string} part */
function isRomajiPart (part) {
  const clean = foldMacrons(part.toLowerCase()).replace(/^'+|'+$/g, '')
  if (!clean) return false
  if (/^\d+$/.test(clean)) return true
  return MORA_WORD.test(clean)
}

/**
 * Whether a single synonym string is a short Japanese romaji nickname like "Daiseijo" or "KonoSuba".
 * @param {string} text
 * @param {{ title?: { romaji?: string, english?: string, native?: string, userPreferred?: string } } | null} [media]
 */
export function isShortRomajiSynonym (text, media = null) {
  const raw = String(text || '').trim().replace(/\s+/g, ' ')
  if (raw.length < MIN_LENGTH || raw.length > MAX_LENGTH) return false
  if (!ALLOWED_CHARS.test(raw) || !HAS_LETTER.test(raw)) return false

  // Reject all-caps initialisms/acronyms like "SAO", "OVA", "ONA", "JJK", "COTE".
  const lettersOnly = raw.replace(/[^A-Za-zāīūēōĀĪŪĒŌâîûêôÂÎÛÊÔ]/g, '')
  if (!lettersOnly || (lettersOnly === lettersOnly.toUpperCase() && lettersOnly !== lettersOnly.toLowerCase())) {
    return false
  }

  const words = raw.split(' ')
  if (words.length > 3) return false
  if (words.length === 3 && !PARTICLES.has(foldMacrons(words[1].toLowerCase()))) return false

  // Allow a single short hyphenated name with a Japanese honorific (e.g. "Alya-san", "Kaguya-sama", "Komi-san").
  if (words.length === 1) {
    const honorific = foldMacrons(words[0].toLowerCase()).replace(/[.!?]+$/g, '').match(/^([a-z0-9']{2,12})-([a-z]+)$/)
    if (honorific && HONORIFICS.has(honorific[2]) && !ENGLISH_WORDS.has(honorific[1])) {
      return true
    }
  }

  const alphaParts = []
  for (const word of words) {
    const stripped = word.replace(/^[.!?:]+|[.!?:]+$/g, '')
    if (!stripped) return false
    const parts = stripped.split(/[-:]/)
    if (parts.some(part => !part)) return false
    for (const part of parts) {
      if (!isRomajiPart(part)) return false
      const norm = foldMacrons(part.toLowerCase()).replace(/'/g, '')
      if (!/^\d+$/.test(norm)) alphaParts.push(norm)
    }
  }

  if (!alphaParts.length) return false

  // Reject if every non-numeric word is an ordinary English word (e.g. "Season 2", "Demon", "Hero", "Game").
  if (alphaParts.every(part => ENGLISH_WORDS.has(part))) return false

  // If the candidate appears verbatim as a phrase in the English title but not in the romaji title,
  // treat it as an English short title unless it has unmistakable multi-mora Japanese shape.
  const english = titleKey(media?.title?.english)
  const romaji = titleKey(media?.title?.romaji)
  const candidateKey = titleKey(raw)
  if (english && candidateKey && english.includes(candidateKey) && (!romaji || !romaji.includes(candidateKey))) {
    // Allow genuine romaji contractions whose parts still come from the romaji title (e.g. "KonoSuba").
    const romajiCompact = romaji.replace(/[^a-z0-9]/g, '')
    const candidateCompact = candidateKey.replace(/[^a-z0-9]/g, '')
    if (!romajiCompact || (!romajiCompact.includes(candidateCompact) && alphaParts.every(p => p.length <= 5))) {
      return false
    }
  }

  return true
}

/**
 * Deduplicates a show's synonyms, drops any that repeat its main titles, and splits them into:
 * - `shortRomaji`: short romaji nicknames for the top summary cell (at most MAX_PROMOTED)
 * - `other`: every remaining synonym for "More details" (never repeating anything in `shortRomaji`)
 * @param {any} media
 * @returns {{ shortRomaji: string[], other: string[] }}
 */
export function splitSynonyms (media) {
  const knownTitles = new Set(
    [media?.title?.romaji, media?.title?.english, media?.title?.native, media?.title?.userPreferred]
      .filter(Boolean)
      .map(titleKey)
  )
  const seen = new Set()
  const unique = []
  for (const entry of Array.isArray(media?.synonyms) ? media.synonyms : []) {
    const clean = String(entry || '').trim().replace(/\s+/g, ' ')
    if (!clean) continue
    if (knownTitles.has(titleKey(clean))) continue
    const key = dedupeKey(clean)
    if (!key || seen.has(key)) continue
    seen.add(key)
    unique.push(clean)
  }

  const shortRomaji = []
  const other = []
  for (const synonym of unique) {
    if (shortRomaji.length < MAX_PROMOTED && isShortRomajiSynonym(synonym, media)) {
      shortRomaji.push(synonym)
    } else {
      other.push(synonym)
    }
  }

  return { shortRomaji, other }
}
