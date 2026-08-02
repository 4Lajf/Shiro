/**
 * Language of a release, read off its name. Pure — no parser, no network.
 *
 * Only used to label fallback results. The app searches Nyaa's English-translated
 * category, so anything reached outside it is shown with an explicit badge rather than
 * silently mixed in: a Polish dub and an untranslated raw are both better than an empty
 * list, but only if the user can see what they are before downloading 8 GB.
 */

/**
 * Ordered: the first match wins, so specific tags beat generic ones.
 *
 * `/` counts as a tag boundary because scene names pair languages with it — "ITA/FRA",
 * "ENG/JAP", "CHS/JPN". Without it a dual-language release reads as untagged, which is
 * indistinguishable from English and silently loses the badge.
 */
const LANGUAGE_TAGS = [
  // No hyphen in the boundary: half the scene is named "…-Raws" (Erai-raws ships
  // multi-sub, Lilith-Raws ships Chinese), so a group name is not a language signal.
  ['raw', /(?:^|[\s[(_./])(?:RAW|RAWS|未削除|無修正)(?:$|[\s\])_./])/i],
  ['ja', /(?:^|[\s[(_./-])(?:JAP|JPN|JP|Japanese\s*only|NoSub|Non[\s-]?Sub)(?:$|[\s\])_./-])/i],
  ['it', /(?:^|[\s[(_./-])(?:ITA|Italian|Sub\s*ITA|iTALiAN)(?:$|[\s\])_./-])/i],
  ['fr', /(?:^|[\s[(_./-])(?:VOSTFR|VF|FRENCH|FRE|Fran[cç]ais)(?:$|[\s\])_./-])/i],
  ['es', /(?:^|[\s[(_./-])(?:CASTELLANO|ESP|SPA|Espa[nñ]ol|Sub\s*Esp)(?:$|[\s\])_./-])/i],
  ['pt', /(?:^|[\s[(_./-])(?:PT-?BR|POR|Legendado|Dublado|Portugu[eê]s)(?:$|[\s\])_./-])/i],
  ['de', /(?:^|[\s[(_./-])(?:GER|GERMAN|Deutsch|DUB\s*GER)(?:$|[\s\])_./-])/i],
  ['pl', /(?:^|[\s[(_./-])(?:PL|POL|Napisy|Lektor|Dubbing\s*PL)(?:$|[\s\])_./-])/i],
  ['ru', /(?:^|[\s[(_./-])(?:RUS|RU|Russian)(?:$|[\s\])_./-])|[Ѐ-ӿ]/],
  ['zh', /(?:^|[\s[(_./-])(?:CHS|CHT|GB|BIG5|简|繁|中文|简繁)(?:$|[\s\])_./-])|[一-鿿]/],
  ['ko', /(?:^|[\s[(_./-])(?:KOR|Korean)(?:$|[\s\])_./-])|[가-힯]/],
  ['ar', /(?:^|[\s[(_./-])(?:ARA|Arabic|مترجم)(?:$|[\s\])_./-])/i]
]

/** Names shown on the badge. */
export const LANGUAGE_LABELS = {
  raw: 'RAW',
  ja: 'Japanese',
  it: 'Italian',
  fr: 'French',
  es: 'Spanish',
  pt: 'Portuguese',
  de: 'German',
  pl: 'Polish',
  ru: 'Russian',
  zh: 'Chinese',
  ko: 'Korean',
  ar: 'Arabic',
  other: 'Non-English'
}

/**
 * Best-guess language code for a release name, or `null` when it looks English.
 * @param {string} title
 * @returns {string | null}
 */
export function detectReleaseLanguage (title) {
  const t = String(title || '')
  if (!t) return null
  // An explicit English marker wins outright — "Multi-Sub" releases carry every tag.
  if (/(?:^|[\s[(_./-])(?:ENG|English|Multi[\s-]?Sub|MultiSub|Dual[\s-]?Audio)(?:$|[\s\])_./-])/i.test(t)) {
    return null
  }
  for (const [code, re] of LANGUAGE_TAGS) {
    if (re.test(t)) return code
  }
  return null
}

/**
 * Label for a fallback row. `known` is the language the *source* implies when the name
 * itself carries no tag — a row pulled from the all-anime category is non-English by
 * construction even when it says nothing.
 * @param {string} title
 * @param {string} [known]
 * @returns {string}
 */
export function releaseLanguageLabel (title, known) {
  const code = detectReleaseLanguage(title) || known || 'other'
  return LANGUAGE_LABELS[code] || LANGUAGE_LABELS.other
}
