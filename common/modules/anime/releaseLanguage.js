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

/*
 * ---------------------------------------------------------------------------------------
 * Source-bucket evidence. Everything below judges rows that reached the pool through a
 * non-English *search scope*, and is deliberately kept out of `detectReleaseLanguage`: that
 * function labels every row from every host, and widening its English vocabulary would
 * promote rows that were never in question.
 * ---------------------------------------------------------------------------------------
 */

/**
 * Explicit English: the title says English subtitles or English audio in so many words.
 *
 * `+` and `,` count as boundaries next to the usual ones because sub lists are written
 * "JPN+ENG" and "Eng, Spa". `EN` is only read in a bracket of its own or glued to "sub" —
 * as a bare token it is too short to mean anything.
 */
const EXPLICIT_ENGLISH_RX = /(?:^|[\s[(_./+,-])(?:ENG|English|Eng(?:lish)?[\s_.-]?(?:Subs?|Subbed|Subtitles?|Dub(?:bed)?)|EN[\s_.-]?Subs?|Subs?[\s_.-]?(?:EN|ENG))(?:$|[\s\])_./+,-])|[[(]EN[\])]/i
/** "Multi-Sub" releases carry every common track, English first among them. */
const MULTI_SUB_RX = /(?:^|[\s[(_./+,-])(?:Multi[\s_.-]?Subs?|MultiSubs?|Multiple[\s_.-]Subtitles?)(?:$|[\s\])_./+,-])/i
/** Japanese plus an English dub, in the English scene's own vocabulary. */
const DUAL_AUDIO_RX = /(?:^|[\s[(_./+,-])Dual[\s_.-]?Audio(?:$|[\s\])_./+,-])/i

/** Latin-American Spanish packs: `[Dual Audio Latino]`. */
const LATINO_RX = /(?:^|[\s[(_./-])Latino(?:$|[\s\])_./-])/i
/** Chinese subtitle *tokens* — not bare CJK glyphs, which are as often a Japanese title. */
const CJK_SUB_TOKEN_RX = /(?:^|[\s[(_./-])(?:CHS|CHT|BIG5|简体|繁体|简繁|中文)(?:$|[\s\])_./-])/i
/** Cyrillic, CJK ideographs, Hangul: script, not a language claim, once tokens are read. */
const BARE_SCRIPT_RX = /[\u0400-\u04FF\u4E00-\u9FFF\uAC00-\uD7AF]/g

/**
 * A language the title *names* other than English, read harder than `detectReleaseLanguage`
 * reads it, or `null`.
 *
 * Two differences, both in the direction of keeping a row foreign:
 *
 *  - Lists separated by `,` `+` `|` `&` `;` count: `(VF, FRENCH, VOSTFR, Multi-Subs)` names
 *    French three times, and `detectReleaseLanguage` sees none of them because a comma is not
 *    one of its tag boundaries.
 *  - "Multi-Sub" and "Dual Audio" do not short-circuit. Neither says *which* languages:
 *    `-Tsundere-Raws (ADN) (VF, FRENCH, VOSTFR, Multi-Subs)` is a French service's French and
 *    German tracks, `[Dual Audio][Sub Esp]` a Japanese and a Spanish one.
 *
 * Japanese and RAW tags are ignored next to "Dual Audio" / "Multi-Sub" — there `JPN` names
 * the original track, not the subtitles. Bare Cyrillic/CJK/Hangul glyphs are ignored
 * throughout: they are the native title of an English release as often as a subtitle claim.
 *
 * @param {string} t
 * @returns {string | null}
 */
function namedForeignLanguage (t) {
  const spaced = t.replace(/[,+|&;]/g, ' ')
  const letters = spaced.replace(BARE_SCRIPT_RX, ' ')
  const multiTrack = DUAL_AUDIO_RX.test(t) || MULTI_SUB_RX.test(t)
  for (const [code, re] of LANGUAGE_TAGS) {
    if (multiTrack && (code === 'ja' || code === 'raw')) continue
    if (re.test(letters)) return code
  }
  if (LATINO_RX.test(spaced)) return 'es'
  if (CJK_SUB_TOKEN_RX.test(spaced)) return 'zh'
  return detectGroupLanguage(t)
}

/**
 * Explicit in-title evidence that the release is usable in English.
 *
 * Stronger than "no foreign tag": the title must *say* English subs or an English dub, or
 * say "Multi-Sub" / "Dual Audio" while naming no other language. `[Multi Subs] VOSTFR` and
 * `[Dual Audio][Sub Esp]` are not English evidence; `[Dual Audio][Eng/Spa Subs]` is.
 *
 * @param {string} title
 * @returns {boolean}
 */
export function hasEnglishReleaseMarker (title) {
  const t = String(title || '')
  if (!t) return false
  if (EXPLICIT_ENGLISH_RX.test(t)) return true
  return (MULTI_SUB_RX.test(t) || DUAL_AUDIO_RX.test(t)) && !namedForeignLanguage(t)
}

/**
 * Language a title *states* for a row whose English-ness is in question, or `null`.
 *
 * `detectReleaseLanguage`, then — unless the title names English outright — the harder
 * reading of `namedForeignLanguage`, which catches comma-listed tags and the foreign
 * "Multi-Sub" / "Dual Audio" packs that `detectReleaseLanguage` waves through as English.
 *
 * @param {string} title
 * @returns {string | null}
 */
export function statedReleaseLanguage (title) {
  const t = String(title || '')
  const code = detectReleaseLanguage(t)
  if (code) return code
  if (EXPLICIT_ENGLISH_RX.test(t)) return null
  return namedForeignLanguage(t)
}

/**
 * Group names too generic to say who subbed anything. They sit in the fansub archive
 * because someone once released under them, and so does every uploader who wants no name.
 */
const GENERIC_GROUP_NAMES = new Set(['anon', 'anonymous', 'unknown', 'nogroup', 'none'])

/**
 * Language label for a row that only reached the pool through a *non-English source bucket*
 * — Nyaa's all-anime `1_0` fallback, Tokyo Toshokan's non-English listing — or `null` when
 * the row is English after all.
 *
 * The bucket is not the release. A `1_0` search returns English-translated rows the narrower
 * `1_2` ladder simply missed (`[Exiled-Destiny] Comic Party: Revolution Complete (Dual
 * Audio)` is filed `1_2` on Nyaa and was folded as "Non-English" all the same), so the row
 * is judged on its own evidence, strongest first:
 *
 *  1. A title that names a foreign language keeps it — `VOSTFR`, `Sub ITA`, `PT-BR`, `[RUS]`
 *     — whatever its category says.
 *  2. The row's own classification wins when the source states one. Nyaa `1_2`
 *     (English-translated) is English; `1_3` (non-English), `1_4` (raw), any other Nyaa
 *     category, and Tokyo Toshokan's non-English listing (`statedForeign`) stay non-English
 *     even when the title carries an English marker — uploaders file `[Eng Sub]` packs under
 *     raw, and the classification is the better-curated of the two.
 *  3. Only with no classification at all: an explicit English marker in the title (English
 *     subs, Dual Audio, Multi-Sub), then a known English fansub group (fansubdb lists only
 *     groups that sub in English), makes the row English.
 *
 * Everything else keeps the bucket's label: absence of evidence never unfolds.
 *
 * @param {string} title
 * @param {{ category?: string, statedForeign?: boolean, isEnglishGroup?: (group: string) => boolean }} [opts]
 * @returns {string | null}
 */
export function sourceBucketLanguageLabel (title, opts = {}) {
  const code = statedReleaseLanguage(title)
  if (code) return LANGUAGE_LABELS[code] || LANGUAGE_LABELS.other
  const category = String(opts.category || '')
  if (category === '1_2') return null
  if (category === '1_4') return LANGUAGE_LABELS.raw
  if (category || opts.statedForeign) return LANGUAGE_LABELS.other
  if (hasEnglishReleaseMarker(title)) return null
  if (typeof opts.isEnglishGroup === 'function') {
    const group = String(title || '').match(LEADING_GROUP_RX)?.[1]?.trim() || ''
    const folded = group.toLowerCase().replace(/[^a-z0-9]/g, '')
    if (folded && !GENERIC_GROUP_NAMES.has(folded) && opts.isEnglishGroup(group)) return null
  }
  return LANGUAGE_LABELS.other
}
