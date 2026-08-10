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

/**
 * Language codes that may be read from a **group name**, and nothing else.
 *
 * A group name is different evidence from a title tag. `[Diogo4D-PT-Fansub]` carries no
 * language tag anywhere in its title — it was AutoGrab's pick on Steins;Gate — and the only
 * thing that gives it away is that the group says what it subs in. A group named for a
 * language subs in that language; that is a statement about what the release *contains*,
 * where the same token in a title is just a tag.
 *
 * The list is deliberately short, and short in one direction: every code left out simply
 * means "not folded", which is the safe failure. Bare two-letter tokens collide badly in
 * release names — `PT` is also **Part**, and `IT`, `NO`, `IN`, `IS`, `AM`, `AS` are ordinary
 * English words — so only two-letter codes that are neither English words nor common
 * abbreviations are here, and everything else must say itself in three letters.
 */
const GROUP_LANGUAGE_CODES = [
  ['pt', ['pt', 'ptbr', 'por', 'bra']],
  ['es', ['es', 'esp', 'spa', 'cast', 'lat']],
  ['fr', ['fr', 'fre', 'fra', 'vf', 'vostfr']],
  ['it', ['ita']],
  ['de', ['de', 'ger', 'deu']],
  ['pl', ['pl', 'pol']],
  ['ru', ['ru', 'rus']],
  ['ar', ['ar', 'ara']],
  ['zh', ['zh', 'chs', 'cht']],
  ['ko', ['kor']],
  ['tr', ['tur']],
  ['vi', ['vie']],
  ['th', ['tha']],
  ['id', ['ind']]
]

/**
 * The group, if the title names one in the leading bracket.
 *
 * Read off the string rather than a parse object on purpose — this module states it is pure
 * and parserless, and it is called from the cascade before anything has been parsed.
 */
const LEADING_GROUP_RX = /^\s*[[(]([^\])]{1,40})[\])]/

/**
 * Language a *group name* declares, or `null`.
 *
 * Tokens must be delimited (`-PT-`, `PT-BR`, `[ES]`), never a bare substring, or `Portugues`
 * would match `PT` and every group with `it` inside its name would read as Italian.
 *
 * @param {string} title
 * @returns {string | null}
 */
export function detectGroupLanguage (title) {
  const group = String(title || '').match(LEADING_GROUP_RX)?.[1]
  if (!group) return null
  // Split on the delimiters a group name actually uses, so only whole tokens are compared.
  const tokens = group.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  if (!tokens.length) return null
  for (const [code, names] of GROUP_LANGUAGE_CODES) {
    if (tokens.some((t) => names.includes(t))) return code
  }
  return null
}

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
 *
 * The order is the safety property, and it only works in this order: **evidence that the
 * release has no English subtitles**, never "carries a non-English tag". Most English
 * releases say nothing about their subtitles at all, so absence of evidence must never fold
 * — which is why an explicit English marker returns outright, and why falling off the end
 * returns `null` rather than guessing.
 *
 * Checked against the probe corpus: `[Trix] … [Eng subs - VOSTFR]` stays because it says
 * English outright, `[Valenciano] Kimi no Na wa … [Multi-Sub]` stays for the same reason,
 * and `[Diogo4D-PT-Fansub]` folds on its group name — the last of these being the row that
 * had no title evidence whatsoever.
 *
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
  // Last, because a tag in the title is more specific than the group's usual language: a
  // Portuguese group's English-tagged release has already returned above.
  return detectGroupLanguage(t)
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
