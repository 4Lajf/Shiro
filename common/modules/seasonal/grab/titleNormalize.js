/**
 * Title variant expansion + folded compare for AL ↔ Nyaa naming drift.
 * Search queries: romaji → english → latin synonyms/overrides. Never CJK/native.
 * @see docs/autograb-design-sheet.md §5.1
 */

const SEASON_RE = /\b(?:(\d+)(?:st|nd|rd|th)\s*season|season\s*(\d+)|s\s*(\d{1,2}))\b/gi
/** Roman season markers: trailing, or before dashed episode / brackets (Overlord II - 01). */
const ROMAN_SEASON_RE = /\s+\b(II|III|IV|V|VI|VII|VIII|IX|X)\b(?=\s*$|\s*[-–~[(])/i
const ROMAN_TO_INT = {
  ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10
}
/** Inverse of ROMAN_TO_INT for season-tagged Nyaa stems (Erai uses II, SubsPlease uses S2). */
export const INT_TO_ROMAN = {
  2: 'II', 3: 'III', 4: 'IV', 5: 'V', 6: 'VI', 7: 'VII', 8: 'VIII', 9: 'IX', 10: 'X'
}

/**
 * English ordinal for "2nd Season" / "3rd Season" fansub titles (Erai-raws style).
 * @param {number} n
 * @returns {string}
 */
export function seasonOrdinalLabel (n) {
  const x = Number(n)
  if (!Number.isFinite(x) || x < 1 || x > 30) return ''
  const mod100 = x % 100
  const mod10 = x % 10
  const suf = (mod100 >= 11 && mod100 <= 13)
    ? 'th'
    : mod10 === 1 ? 'st' : mod10 === 2 ? 'nd' : mod10 === 3 ? 'rd' : 'th'
  return `${x}${suf}`
}

/**
 * Prefer SubsPlease "S2", then ordinal "2nd Season", then Roman "II" for stem ranking.
 * @param {string} q
 * @returns {number}
 */
function seasonSearchFormRank (q) {
  if (/\bS\d{1,2}\b/i.test(q)) return 0
  if (/\b\d+(?:st|nd|rd|th)\s+season\b/i.test(q)) return 1
  if (/\bseason\s+\d+\b/i.test(q)) return 2
  if (/\b(?:II|III|IV|V|VI|VII|VIII|IX|X)\b/i.test(q)) return 3
  return 4
}
const PARTICLE_WO = /\bwo\b/gi
/** Hiragana, katakana, CJK ideographs, Hangul — never useful for Nyaa search. */
const CJK_RE = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/
const TV_MARKER_RE = /(?:\s*[\(\[]\s*tv\s*[\)\]]|\s+\btv\b)\s*$/i
/** Split subtitle only when both sides look like real title chunks (keep "Re:Zero"). */
const SUBTITLE_SPLIT_RE = /\s*[:：]\s+|\s*,\s+|\s+[—–]\s+|\s+-\s+/

/**
 * Short trailing arc labels from dash/colon sequels ("… - SOTSU", "…: … Sotsu").
 * Used so season>1 keeps bare Erai bodies instead of forced S{n}.
 * @param {string} title
 * @returns {string[]} folded alnum tails
 */
function namedArcTailsFromTitle (title) {
  const s = String(title || '').trim()
  if (!s) return []
  /** @type {string[]} */
  const out = []
  const push = (tok) => {
    const t = String(tok || '').trim()
    if (!t || /^(?:no|wa|wo|ga|ni|to|the|of|and|a|an|for|with|from|into|you|your)$/i.test(t)) {
      return
    }
    if (/\d/.test(t) || /^(?:II|III|IV|V|VI|VII|VIII|IX|X)$/i.test(t)) return
    const k = foldAlnum(t)
    if (k.length < 3 || k.length > 12) return
    if (!out.includes(k)) out.push(k)
  }
  const dash = s.match(/\s[-–—]\s*([A-Za-z][A-Za-z0-9']{2,15})[!?.…]*\s*$/)
  if (dash?.[1]) push(dash[1])
  const colon = s.match(/^[^:：]+[:：]\s*(.+)$/)
  if (colon?.[1]) {
    const subToks = colon[1]
      .split(/\s+|[-–—]/)
      .map((w) => w.trim())
      .filter(Boolean)
    if (subToks.length >= 2) push(subToks[subToks.length - 1])
  }
  // Two-token "Franchise ArcName" (Noragami Aragoto) — arc name isolates S2 on Nyaa.
  const two = s.match(/^([A-Za-z][\w']{3,24})\s+([A-Za-z][\w']{4,12})[!?.…]*$/)
  if (two?.[2] && !/^(?:Season|Part|Cour|Movie|Special|World|Return|Life|Girl|Boys|Days)$/i.test(two[2])) {
    push(two[2])
  }
  // ALLCAPS arc tokens (Noragami ARAGOTO)
  for (const tok of s.split(/\s+/).filter(Boolean)) {
    const letters = tok.replace(/[^A-Za-z]/g, '')
    if (/^[A-Z]{4,12}$/.test(letters) && !/^(?:SEASON|PART|COUR|MOVIE)$/i.test(letters)) {
      push(letters)
    }
  }
  return out
}

/**
 * Collect named arc tails across a title pool (English dash/colon → romaji bare).
 * @param {string[]} titles
 * @returns {Set<string>}
 */
function collectNamedArcTails (titles) {
  /** @type {Set<string>} */
  const tails = new Set()
  for (const t of titles || []) {
    for (const k of namedArcTailsFromTitle(t)) tails.add(k)
  }
  return tails
}

/**
 * ani.zip / AL meta tokens that almost never appear on Nyaa release lines.
 * Prefer year titles / plain names over these when both exist.
 */
const META_TITLE_TOKEN_RE = /\b(?:remake|reboot|recap|digest|revival)\b/i

/**
 * True when a search stem is a meta nickname (burns Nyaa query slots).
 * @param {string} q
 */
export function isMetaSearchStem (q) {
  return META_TITLE_TOKEN_RE.test(stripSeasonWords(q).body || q)
}

/** English movie/special subtitle junk that extends an otherwise good scene stem. */
const SUBTITLE_JUNK_RE =
  /\b(?:first\s+encounter|the\s+movie|movie|picture\s+drama|recap|digest|compilation|animated\s+tv\s+series|forbidden\s+secrets|you\s+can(?:'?|\s*)t\s+escape|ospite\s+indesiderato|la\s+maxime|mother\s+and\s+children)\b/i

/**
 * True when a stem looks like a movie/special English subtitle extension.
 * @param {string} q
 */
export function isSubtitleJunkStem (q) {
  return SUBTITLE_JUNK_RE.test(stripSeasonWords(String(q || '')).body || q)
}

/** Romance/locale AL synonyms that almost never appear on Nyaa. */
const ROMANCE_LOCALE_STEM_RE =
  /\b(?:ospite|indesiderato|pasozyt|maxime|spirala|uma\s+vida|o\s+lobo|imortal|ganhei|outro\s+mundo|imbativel|apelao|as\s+ben[cç]a\w*|ben[cç][aã]os?|un\s+mundo\s+maravill\w*|sois\s+beni|b[eé]ni\s+monde|neste\s+mundo\s+maravilh\w*|minha\s+hist[oó]ria|hist[oó]ria\s+de\s+amor|mon\s+histoire|histoire\s+d|amour\s+avec)\b/i

/**
 * @param {string} q
 */
export function isRomanceLocaleStem (q) {
  return ROMANCE_LOCALE_STEM_RE.test(stripSeasonWords(String(q || '')).body || q)
}

/**
 * Localized gloss extensions of a short bare title ("uzumaki spirala",
 * "beastars o lobo bom") — prefer the bare franchise token for Nyaa.
 * Not ordinary English scene titles ("mekakucity actors").
 * @param {string} q
 * @param {string[]} [pool]
 */
export function isTranslationExtensionStem (q, pool = []) {
  const body = String(stripSeasonWords(String(q || '').trim()).body || q || '').trim()
  const toks = body.split(/\s+/).filter(Boolean)
  if (toks.length < 2) return false
  const head = foldAlnum(toks[0])
  // "Elfen Song" / "Elfic Song" glosses of glued "elfenlied" (head may be < 6)
  if (toks.length === 2 && /^(?:song|lied)$/i.test(toks[1]) && head.length >= 4) {
    if (
      pool.some((other) => {
        if (other === q) return false
        const ok = foldAlnum(stripSeasonWords(other).body || other)
        if (ok.length < 8 || ok === foldAlnum(body)) return false
        if (ok.startsWith(head)) return true
        // Near-spelling heads (elfic ≈ elfen) vs glued compound prefix
        if (ok.length < head.length) return false
        const pref = ok.slice(0, head.length)
        let diff = 0
        for (let i = 0; i < head.length; i++) if (pref[i] !== head[i]) diff++
        return diff <= 2
      })
    ) {
      return true
    }
  }
  // Short franchise tokens only (Uzumaki, Beastars) — not "spy classroom" heads
  if (head.length < 6 || head.length >= 12) return false
  // Two-token: localized gloss tails are short (Spirala); long romaji (okarishimasu) is not
  if (toks.length === 2) {
    if (String(toks[1]).length > 10) return false
    // English scene nouns are the real title, not a locale gloss
    if (
      /^(?:actors?|days?|project|chronicles?|adventures?|records?|diary|files?|wars?|tales?|legends?|story|stories|girls?|boys?|city|island|academy|high|school|season|fortress|labyrinth|magic)$/i.test(
        toks[1]
      )
    ) {
      return false
    }
    // Brand + spin-off tag ("konosuba bakuen") when the tag appears in a JP-particle
    // romaji dump — not a locale gloss of the bare franchise nick.
    const tail = foldAlnum(toks[1])
    if (
      tail.length >= 4 &&
      pool.some((other) => {
        if (other === q) return false
        const ob = String(stripSeasonWords(other).body || other).trim()
        if (!/\b(?:no|wa|wo|ga|ni|o)\b/i.test(ob)) return false
        const ok = foldAlnum(ob)
        return ok.includes(head) && ok.includes(tail) && ok.length > head.length + tail.length + 4
      })
    ) {
      return false
    }
    // Longer Hepburn tails ("yamemasu") are franchise compounds of a comma-split head
    // crumb ("Yuusha" from "Yuusha, Yamemasu") — not locale glosses (spirala ≤7 / romance).
    if (tail.length >= 8 && !isRomanceLocaleStem(q)) {
      return false
    }
  }
  if (toks.length >= 3) {
    const rest = toks.slice(1)
    // Full romaji dumps after a glued nick ("eiyuuou bu wo kiwameru") — not glosses.
    // Include "de" (Itsuka Ano Umi de) — also a Romance preposition, but JP romaji
    // arcs must not be demoted as "KanColle" translation extensions.
    if (rest.some((t) => /^(?:no|wa|wo|ga|ni|to|mo|ya|kara|made|de)$/i.test(t))) return false
    // Require a Romance/Germanic article — NOT English "the" (Parasyte the Maxim).
    const hasEuroArticle = rest.some((t) =>
      /^(?:o|a|os|as|do|da|dos|das|el|la|los|las|le|les|un|une|der|die|das|dem|den|ein|eine)$/i.test(t)
    )
    if (!hasEuroArticle) return false
  }
  return pool.some((other) => {
    if (other === q) return false
    const ot = String(stripSeasonWords(other).body || other)
      .trim()
      .split(/\s+/)
      .filter(Boolean)
    // Bare single-token only — not matching the head of a longer title
    return ot.length === 1 && foldAlnum(ot[0]) === head
  })
}

/**
 * Short single-token stems that are proper suffixes of a longer compound in the pool
 * ("monogatari" ⊂ "bakemonogatari") — pollute Nyaa with franchise-wide false hits.
 * @param {string} q
 * @param {string[]} [pool]
 */
export function isCompoundSuffixStem (q, pool = []) {
  const body = String(stripSeasonWords(String(q || '').trim()).body || q || '').trim()
  const toks = body.split(/\s+/).filter(Boolean)
  if (toks.length !== 1) return false
  const key = foldAlnum(body)
  // Borderline scene lengths only — longer singles are usually the real title
  if (key.length < 8 || key.length > 14) return false
  return pool.some((other) => {
    if (other === q) return false
    const ob = String(stripSeasonWords(String(other || '').trim()).body || other || '').trim()
    const ot = ob.split(/\s+/).filter(Boolean)
    const ok = foldAlnum(ob)
    // Glued compound parent: bakemonogatari ⊃ monogatari
    if (ot.length === 1) return ok.length >= key.length + 3 && ok.endsWith(key)
    if (ot.length >= 2 && foldAlnum(ot[ot.length - 1]) === key) {
      // "enen no shouboutai" / "ao no …" — noun after JP particle is a crumb
      if (ot.length >= 3 && /^(?:no|wa|wo|ga|ni)$/i.test(ot[ot.length - 2])) return true
      // Brand + distinctive nick ("bang dream yumemita") — keep the nick
      const prefix = ot.slice(0, -1)
      if (
        prefix.length >= 1 &&
        prefix.length <= 2 &&
        prefix.every((w) => foldAlnum(w).length <= 6) &&
        !prefix.some((w) => /^(?:no|wa|wo|ga|ni|de|to|the|a|an|of)$/i.test(w))
      ) {
        return false
      }
      return true
    }
    return false
  })
}

/**
 * Arc fragments that end on a function word ("tower of god return of the") —
 * almost never appear on Nyaa; prefer the shorter franchise stem.
 * @param {string} q
 */
export function isTruncatedArcStem (q) {
  const body = stripSeasonWords(String(q || '').trim()).body || String(q || '').trim()
  const toks = body.split(/\s+/).filter(Boolean)
  const last = toks[toks.length - 1] || ''
  if (/^(?:the|a|an|of|and|or|to|for|in|on|at|by|as|with|from)$/i.test(last)) {
    // Artistic mora spacing ("So Ra No Wo To") ends on Hepburn "to"/"a"/"o" —
    // not English preposition truncation ("return of the").
    const shortToks = toks.filter((t) => t.length <= 2).length
    if (
      toks.length >= 4 &&
      shortToks >= Math.ceil(toks.length * 0.6) &&
      !toks.some((t) => t.length >= 5) &&
      /^(?:to|a|o)$/i.test(last)
    ) {
      return false
    }
    return true
  }
  // Cut mid-emphasis ("the 100 girlfriends who really" ← full title continues)
  if (toks.length >= 4 && /^(?:really|very|so|just|even|still)$/i.test(last)) return true
  return false
}

/**
 * Descriptive English extensions ("viral hit how to fight") — prefer the compact scene title.
 * @param {string} q
 * @param {string[]} [pool]
 */
export function isDescriptiveExtensionStem (q, pool = []) {
  const body = String(stripSeasonWords(String(q || '').trim()).body || q || '').trim().toLowerCase()
  const toks = body.split(/\s+/).filter(Boolean)
  if (toks.length < 4) return false
  if (!/\b(?:how\s+to|way\s+to|guide\s+to)\b/i.test(body)) return false
  const alnum = foldAlnum(body)
  return pool.some((other) => {
    if (other === q) return false
    const ob = foldAlnum(stripSeasonWords(other).body || other)
    return ob.length >= 6 && alnum.startsWith(ob) && alnum.length > ob.length + 5
  })
}

/**
 * Short single-token scene nicknames (nigoriri, kanokari) — fine as match keys,
 * but they burn the Nyaa query budget when multi-word stems exist.
 * Season tags are stripped first so "kanokari s3" / "kanokari 3rd Season" count as cryptic.
 * @param {string} q
 * @returns {boolean}
 */
export function isCrypticSearchNick (q) {
  const body = stripSeasonWords(String(q || '').trim()).body || String(q || '').trim()
  const toks = body.split(/\s+/).filter(Boolean)
  // Single token under 12 alnum chars (kokoroco, korezombie, jigokuraku), or "nick N"
  // with a tiny head. Official romaji like jigokuraku is re-added in searchBases when
  // the English primary is short.
  if (toks.length === 1) return foldAlnum(body).length < 12
  if (toks.length === 2 && /^\d{1,2}$/.test(toks[1]) && foldAlnum(toks[0]).length < 12) return true
  // ani.zip two-token nicks with a long head + tiny tail ("ichigeki ane") —
  // require tail ≤3 so real romaji like "kaizoku oujo" / "dodge danko" stay searchable.
  if (
    toks.length === 2 &&
    !/^\d/.test(toks[0]) &&
    toks[0].length >= 6 &&
    toks[1].length <= 3 &&
    foldAlnum(body).length < 16
  ) {
    return true
  }
  return false
}

/**
 * Calendar premiere years that appear as scene tags — not sci-fi brand years (2099).
 * @param {number} n
 */
function isAnimePremiereYear (n) {
  return Number.isFinite(n) && n >= 1980 && n <= 2027
}

/**
 * Scene titles often include a premiere year: "Show (2022)".
 * Sci-fi brand years ("Maou 2099") also match the digit pattern but are not tags.
 * @param {string} q
 */
export function hasYearSearchTag (q) {
  const s = String(q || '')
  for (const m of s.matchAll(/\(\s*((?:19|20)\d{2})\s*\)|\b((?:19|20)\d{2})\b/g)) {
    const y = Number(m[1] || m[2])
    if (isAnimePremiereYear(y)) return true
  }
  return false
}

/**
 * Drop premiere-year tokens for episode AND-queries (Erai rarely puts "2025" in the title).
 * Keep sci-fi brand years ("Maou 2099") so dashed queries stay distinctive.
 * @param {string} q
 * @returns {string}
 */
export function stripYearSearchTag (q) {
  return String(q || '')
    .replace(/\(\s*((?:19|20)\d{2})\s*\)/g, (full, y) => (isAnimePremiereYear(Number(y)) ? ' ' : full))
    .replace(/\b((?:19|20)\d{2})\b/g, (full, y) => (isAnimePremiereYear(Number(y)) ? ' ' : full))
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Year tag on a short crumb ("alchemist 2009") — must not beat remake titles
 * like "fullmetal alchemist brotherhood". Real year stems keep multi-word bodies
 * ("sorairo utility 2025"). Brand years ("Maou 2099") are not premiere tags.
 * @param {string} q
 */
export function isWeakYearStem (q) {
  if (!hasYearSearchTag(q)) return false
  const body = stripYearSearchTag(q)
  const toks = String(body || '').trim().split(/\s+/).filter(Boolean)
  const len = foldAlnum(body).length
  return toks.length === 1 && len < 14
}

/**
 * @param {string} title
 * @returns {boolean}
 */
export function isLatinSearchable (title) {
  const s = String(title || '').trim()
  if (s.length < 3) return false
  if (CJK_RE.test(s)) return false
  // Reject Thai / Arabic / Cyrillic / etc. mixed into "latin" titles from mappings.
  const letters = s.match(/\p{L}/gu) || []
  const latin = s.match(/[A-Za-z]/g) || []
  if (letters.length >= 4 && latin.length < Math.ceil(letters.length * 0.85)) return false
  if (latin.length < 4) return false
  // Reject mostly-numeric / resolution-like junk
  if (/^\d+(\.\d+)?$/.test(s)) return false
  return true
}

/**
 * @param {string} title
 * @returns {string}
 */
export function foldDiacritics (title) {
  return String(title || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
}

/**
 * @param {string} title
 * @returns {string}
 */
export function foldPunctuation (title) {
  return foldDiacritics(title)
    .toLowerCase()
    // Season markers ×× / × (Kakegurui ××) → xx / x for Nyaa latin search
    .replace(/××/g, ' xx ')
    .replace(/×/g, ' x ')
    .replace(/[☆★✦✧＊*]/g, ' ')
    .replace(/[~"'`“”‘’「」『』【】—–\-_:!?.,/\\[\](){}]/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * @param {string} title
 * @returns {string}
 */
export function foldAlnum (title) {
  return foldPunctuation(title).replace(/[^a-z0-9]+/g, '')
}

/**
 * Prefer internal-hyphen brand forms when foldAlnum matches (EX-ARM over exarm).
 * Nyaa indexes "Ex-Arm"; glued "exarm" misses.
 * Does NOT apply to Hepburn syllable splits (Hyou-ka) — those prefer glued.
 * @param {string} a
 * @param {string} b
 * @returns {boolean} true if `a` should replace `b`
 */
export function preferHyphenatedBrand (a, b) {
  const fa = foldAlnum(a)
  const fb = foldAlnum(b)
  if (!fa || fa !== fb || fa.length > 12) return false
  // Digit/letter brands with a hyphen (EX-ARM / ex-arm), not Hepburn "Hyou-ka"
  if (!/[A-Za-z0-9]{2,}-[A-Za-z0-9]{2,}/.test(String(a || ''))) return false
  const bHy = /[A-Za-z0-9]{2,}-[A-Za-z0-9]{2,}/.test(String(b || ''))
  return !bHy
}

/**
 * Prefer dash-arc English ("Bear - Punch!") over glued ("Bear Punch!") when foldAlnum
 * matches — named-arc detection and Erai bare bodies need the dash form.
 * @param {string} a
 * @param {string} b
 * @returns {boolean} true if `a` should replace `b`
 */
export function preferDashArcTitle (a, b) {
  const fa = foldAlnum(a)
  const fb = foldAlnum(b)
  if (!fa || fa !== fb) return false
  const dash = (s) => /\s[-–—]\s*[A-Za-z][A-Za-z0-9']{2,15}[!?.…]*\s*$/.test(String(s || ''))
  return dash(a) && !dash(b)
}

/**
 * Prefer glued Hepburn over hyphen syllable splits (Hyouka over Hyou-ka).
 * Nyaa indexes "Hyouka"; spaced "hyou ka" from foldPunctuation misses.
 * @param {string} a
 * @param {string} b
 * @returns {boolean} true if `a` should replace `b`
 */
export function preferGluedHepburn (a, b) {
  const fa = foldAlnum(a)
  const fb = foldAlnum(b)
  if (!fa || fa !== fb || fa.length > 16) return false
  const hepburnHy = (s) => /[A-Za-z]{2,6}-[a-z]{1,4}\b/.test(String(s || ''))
  return !hepburnHy(a) && hepburnHy(b)
}

/**
 * Prefer compound romaji over syllable-spaced duplicates
 * ("Kijin Gentoushou" over "Kijin Gentou Shou") when foldAlnum matches.
 * Does NOT prefer fully glued blobs ("kijingentoushou") over real multi-word titles.
 * @param {string} a
 * @param {string} b
 * @returns {boolean} true if `a` should replace `b`
 */
export function preferDenserTitle (a, b) {
  const fa = foldAlnum(a)
  const fb = foldAlnum(b)
  if (!fa || fa !== fb) return false
  const ta = String(a || '').trim().toLowerCase().split(/\s+/).filter(Boolean)
  const tb = String(b || '').trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!ta.length || !tb.length || ta.length >= tb.length) return false
  // Glue short Hepburn mora: "eiyuu ou" → "eiyuuou" (SubsPlease scene nick)
  // Also "hyou ka" → "hyouka"
  if (ta.length === 1 && tb.length === 2) {
    const MORA =
      /^(?:ou|uu|aa|ee|ii|ai|ei|oi|ui|ya|yo|yu|wo|n|ka|ki|ku|ke|ko|sa|shi|su|se|so|ta|chi|tsu|te|to|na|ni|nu|ne|no|ha|hi|fu|he|ho|ma|mi|mu|me|mo|ra|ri|ru|re|ro|wa|ga|gi|gu|ge|go)$/i
    if (MORA.test(tb[1]) && tb[0].length >= 3 && fa === foldAlnum(tb.join(''))) return true
  }
  // a must be reachable by joining Hepburn syllable splits of b
  let cur = tb.join(' ')
  const target = ta.join(' ')
  for (let i = 0; i < 4 && cur !== target; i++) {
    const next = romajiSyllableJoinVariants(cur)[0]
    if (!next) break
    cur = next.toLowerCase()
  }
  return cur === target
}

/** English / JP particles that must not be glued into compounds. */
const COMPACT_STOP = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'from',
  'wa', 'wo', 'o', 'ga', 'ni', 'no', 'de', 'mo', 'to', 'ya', 'e', 'ka'
])

/**
 * @param {string} title
 * @returns {string}
 */
export function foldParticles (title) {
  const folded = foldPunctuation(title)
  const toks = folded.split(/\s+/).filter(Boolean)
  const shortToks = toks.filter((t) => t.length <= 2).length
  // Artistic mora spacing ("so ra no wo to"): "wo" is a syllable of "woto", not a particle.
  if (
    toks.length >= 4 &&
    shortToks >= Math.ceil(toks.length * 0.6) &&
    !toks.some((t) => t.length >= 5)
  ) {
    return folded
  }
  return folded.replace(PARTICLE_WO, 'o')
}

/**
 * Remove spaces inside long romanized tokens (Jidou Hanbaiki → Jidouhanbaiki).
 * Conservative: only joins adjacent long alpha tokens (skips wa/o/ni/ga/…).
 * @param {string} title
 * @returns {string}
 */
export function compactCompounds (title) {
  const folded = foldPunctuation(title)
  /** Short Hepburn morae / JP tails that fansub nicks glue (eiyuu ou → eiyuuou). */
  const MORA = /^(?:ou|uu|aa|ee|ii|ai|ei|oi|ui|ya|yo|yu|wo|n)$/i
  // Omit "you" — Erai keeps "Sasayaku You ni…" spaced; gluing starves Nyaa (≠ eiyuuou).
  const JP_TAIL =
    /^(?:shou|chou|jou|tou|dou|kou|hou|sou|rou|mou|nou|ryu|ryo|kyo|shu|chu|tsu|chi|shi)$/i
  return folded.replace(/\b([a-z]{3,})\s+([a-z]{2,8})\b/g, (m, a, b) => {
    if (COMPACT_STOP.has(a) || COMPACT_STOP.has(b)) return m
    // Do not glue ordinary romaji/English pairs ("gimai seikatsu") — Nyaa needs spaces.
    if (b.length <= 2 && MORA.test(b)) return a + b
    if (JP_TAIL.test(b)) return a + b
    return m
  })
}

/**
 * AL stylized mora spacing ("So Ra No Wo To") → Hepburn scene form ("Sora no Woto").
 * Join adjacent short non-particle tokens; keep mid JP particles as separators.
 * @param {string} stem
 * @returns {string[]}
 */
function artisticMoraJoinVariants (stem) {
  const toks = String(stem || '').trim().split(/\s+/).filter(Boolean)
  if (toks.length < 4) return []
  const shortToks = toks.filter((t) => t.length <= 2).length
  if (shortToks < Math.ceil(toks.length * 0.6)) return []
  // Real English / compound titles have longer tokens — leave them alone.
  if (toks.some((t) => t.length >= 5)) return []
  // Clear mid-title particles only — "wo"/"to"/"o" are often mora syllables here.
  const KEEP = /^(?:no|wa|ga|ni|de)$/i
  /** @type {string[]} */
  const out = []
  /** @type {string[]} */
  let buf = []
  const flush = () => {
    if (!buf.length) return
    out.push(buf.join(''))
    buf = []
  }
  for (const t of toks) {
    if (KEEP.test(t)) {
      flush()
      out.push(t.toLowerCase())
    } else {
      buf.push(t.toLowerCase())
    }
  }
  flush()
  if (out.length < 2 || out.length >= toks.length) return []
  const joined = out.join(' ')
  if (!joined || foldAlnum(joined) !== foldAlnum(stem)) return []
  if (joined === String(stem).trim().toLowerCase()) return []
  return [joined]
}

/**
 * Join trailing Hepburn syllable splits for Nyaa ("gentou shou" → "gentoushou").
 * Only when the split looks like romanized Japanese morphology — not English pairs
 * like "dodge danko".
 * @param {string} stem
 * @returns {string[]}
 */
function romajiSyllableJoinVariants (stem) {
  const toks = String(stem || '').trim().split(/\s+/).filter(Boolean)
  if (toks.length < 2) return []
  /** Common trailing morphemes / long-vowel romanization markers. */
  const JP_TAIL =
    /^(?:shou|chou|jou|tou|dou|kou|hou|sou|rou|mou|nou|you|ryu|ryo|kyo|shu|chu|tsu|chi|shi)$/i
  /** Long-vowel / digraph endings — not bare "ai"/"ei" substrings (false-joins "gimai seikatsu"). */
  const JP_MARK = /(?:ou|uu|aa|ee|ii)$|^(?:kyo|shu|chu|tsu|chi|shi)/i
  /** @param {string} t */
  const okTok = (t) => {
    const s = t.toLowerCase()
    if (COMPACT_STOP.has(s) || s.length < 3 || s.length > 8) return false
    return JP_TAIL.test(s) || JP_MARK.test(s)
  }
  const a = toks[toks.length - 2]
  const b = toks[toks.length - 1]
  // Require a JP tail on the right, or long-vowel marks on both sides.
  if (!(JP_TAIL.test(b) || (okTok(a) && okTok(b)))) return []
  if (!okTok(a) || !okTok(b)) return []
  return [[...toks.slice(0, -2), a + b].join(' ')]
}

/**
 * Inverse of glued Hepburn compounds for Nyaa: "ameiro" → "ame-iro" / "ame iro".
 * Erai often hyphenates color tails (Ame-iro) that AL writes glued.
 * Keep the tail list tight — broad JP suffixes false-split urusei/musou/gentoushou.
 * @param {string} stem
 * @returns {string[]}
 */
function romajiHyphenSplitVariants (stem) {
  const toks = String(stem || '').trim().split(/\s+/).filter(Boolean)
  /** @type {string[]} */
  const out = []
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]
    if (!/^[a-z]{5,18}$/i.test(t)) continue
    const m = t.match(/^([a-z]{2,12})(iro)$/i)
    if (!m) continue
    const head = m[1]
    const tail = m[2]
    // Color/iro heads are Hepburn words (ame, sora) — reject false splits like
    // HigeHiro → higeh|iro (head ends in consonant other than n).
    if (head.length < 2 || !/[aeioun]$/i.test(head)) continue
    const rest = (form) => [...toks.slice(0, i), form, ...toks.slice(i + 1)].join(' ')
    out.push(rest(`${head}-${tail}`), rest(`${head} ${tail}`))
  }
  return out
}

/**
 * Glue spaced/hyphen *iro compounds for Nyaa ("sora iro" / "Sora-iro" → "sorairo").
 * @param {string} stem
 * @returns {string[]}
 */
function romajiIroGlueVariants (stem) {
  const s = String(stem || '').trim()
  if (!s) return []
  const glued = s
    .replace(/\b([a-z]{2,12})\s+iro\b/gi, '$1iro')
    .replace(/\b([a-z]{2,12})-iro\b/gi, '$1iro')
  return glued !== s ? [glued] : []
}

/**
 * Erai spaces JP compounds AL glues ("mahoutsukai" → "mahou tsukai",
 * "ooyukiumi" → "ooyuki umi"). Keep the suffix list tight — broad JP suffixes
 * false-split long scene nicks.
 * @param {string} stem
 * @returns {string[]}
 */
function romajiCompoundSpaceVariants (stem) {
  const toks = String(stem || '').trim().split(/\s+/).filter(Boolean)
  /** @type {string[]} */
  const out = []
  // Agent / geography tails Erai indexes spaced; AL often glues.
  const suffixes = ['tsukai', 'umi']
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]
    if (!/^[a-z]{6,24}$/i.test(t)) continue
    for (const suf of suffixes) {
      const re = new RegExp(`^([a-z]{3,14})(${suf})$`, 'i')
      const m = t.match(re)
      if (!m) continue
      const head = m[1]
      // Hepburn noun heads end in a vowel or n (mahou, ooyuki…)
      if (!/[aeioun]$/i.test(head)) continue
      // Avoid tiny heads ("a umi") and near-whole-token tails
      if (head.length < 4) continue
      const rest = [...toks.slice(0, i), `${head} ${m[2]}`, ...toks.slice(i + 1)].join(' ')
      out.push(rest)
    }
  }
  return out
}

/**
 * When foldAlnum ties, prefer hyphen / spaced Hepburn splits for Nyaa tokenization.
 * @param {string} a
 * @param {string} b
 */
function preferNyaaSplitForm (a, b) {
  if (foldAlnum(a) !== foldAlnum(b)) return false
  const fa = foldAlnum(a)
  const aBody = stripSeasonWords(a).body || a
  const bBody = stripSeasonWords(b).body || b
  // Glued Latin brands (Overlord) must beat space-splits from alt titles
  // ("Over Lord") — including when both carry S{n}/II season tags.
  if (foldAlnum(aBody) === foldAlnum(bBody)) {
    const aParts = String(aBody).trim().split(/[\s-]+/).filter(Boolean)
    const bParts = String(bBody).trim().split(/[\s-]+/).filter(Boolean)
    if (Math.min(aParts.length, bParts.length) === 1 && Math.max(aParts.length, bParts.length) === 2) {
      const spaced = aParts.length === 2 ? aParts : bParts
      const gluedLen = foldAlnum(aParts.length === 1 ? aBody : bBody).length
      const splitHasHyphen = /-/.test(aBody) || /-/.test(bBody)
      // Short hyphen brands (EX-ARM) prefer the split; long English halves prefer glued
      if (
        !splitHasHyphen &&
        gluedLen >= 6 &&
        spaced.some((t) => t.length >= 4)
      ) {
        return aParts.length === 1
      }
    }
  }
  // Collapse 2-token Hepburn mora only (hyou ka → hyouka). Keep stylized
  // 3-token scene titles spaced (dan da dan).
  if (fa.length <= 10) {
    const aToks = String(a).trim().split(/[\s-]+/).filter(Boolean).length
    const bToks = String(b).trim().split(/[\s-]+/).filter(Boolean).length
    if (Math.min(aToks, bToks) === 1 && Math.max(aToks, bToks) === 2) {
      const aSplit = /[\s-]/.test(a)
      const bSplit = /[\s-]/.test(b)
      // Short brand splits (ex arm ← EX-ARM) beat glued "exarm"
      const splitForm = aSplit ? a : b
      const parts = String(splitForm).trim().split(/[\s-]+/).filter(Boolean)
      if (
        parts.length === 2 &&
        parts.every((t) => t.length >= 2 && t.length <= 4)
      ) {
        if (aSplit && !bSplit) return true
        if (!aSplit && bSplit) return false
      }
      if (!aSplit && bSplit) return true
      if (aSplit && !bSplit) return false
    }
  }
  const sepScore = (s) => (String(s).match(/[-\s]/g) || []).length
  return sepScore(a) > sepScore(b)
}

/**
 * Dedupe key for search stems. Hyphen/space *iro splits stay distinct from glued
 * forms — SubsPlease indexes "Ameiro" while Erai indexes "Ame-iro".
 * Spaced JP compounds (mahou tsukai / ooyuki umi) stay distinct from AL glues.
 * Syllabic-n runs collapse so "Enn Enn" ↔ "Enen" share a key (prefer shorter).
 * @param {string} q
 */
export function searchQueryDedupeKey (q) {
  const s = String(q || '')
  const alnum = foldAlnum(s)
  if (/\b[a-z]{2,12}-iro\b/i.test(s) || /\b[a-z]{2,12}\s+iro\b/i.test(s)) {
    return `iro-split:${alnum}`
  }
  if (/\b[a-z]{3,14}\s+(?:tsukai|umi)\b/i.test(s)) {
    return `compound-split:${alnum}`
  }
  return alnum.replace(/n{2,}/g, 'n')
}

/**
 * @param {string} title
 * @returns {string}
 */
export function stripTvMarker (title) {
  return String(title || '').replace(TV_MARKER_RE, '').replace(/\s+/g, ' ').trim()
}

/**
 * @param {string} title
 * @returns {{ body: string, season: number | null }}
 */
export function stripSeasonWords (title) {
  let season = null
  // Part/Cour N are arc/cour subdivisions (New World Part 2), not AL season numbers —
  // strip from the body but never treat them as season.
  let body = String(title || '')
    .replace(/\b(?:part|cour)\s*\d+\b/gi, ' ')
    .replace(SEASON_RE, (_, a, b, c) => {
      const n = Number(a || b || c)
      if (Number.isFinite(n) && n > 0) season = n
      return ' '
    })
    .replace(/\s+/g, ' ')
    .trim()

  const roman = body.match(ROMAN_SEASON_RE)
  if (roman?.[1]) {
    const n = ROMAN_TO_INT[String(roman[1]).toLowerCase()]
    if (n) {
      season = season || n
      body = body.replace(ROMAN_SEASON_RE, '').replace(/\s+/g, ' ').trim()
    }
  }
  return { body, season }
}

/**
 * Cour/Part split number from a title blob (Part 2 / Cour 2), or null.
 * @param {string} title
 * @returns {number | null}
 */
export function partSplitNumber (title) {
  const m = String(title || '').match(/\b(?:part|cour)\s*(\d+)\b/i)
  if (!m) return null
  const n = Number(m[1])
  return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * Latin titles from ani.zip / AniDB-style mapping payloads (x-jat, en, …).
 * Prefer shorter scene stems (x-jat) for Nyaa search.
 * @param {any} mappings
 * @returns {string[]}
 */
export function titlesFromAniMappings (mappings) {
  const titles = mappings?.titles
  if (!titles || typeof titles !== 'object') return []
  /** @type {string[]} */
  const preferredKeys = ['x-jat', 'en', 'en-us', 'en-gb', 'ja-latn']
  const seen = new Set()
  /** @param {unknown} t @param {string[]} bucket */
  const push = (t, bucket) => {
    const s = String(t || '').trim()
    if (!isLatinSearchable(s)) return
    const key = foldAlnum(s)
    if (!key || key.length < 4) return
    if (seen.has(key)) {
      const idx = bucket.findIndex((x) => foldAlnum(x) === key)
      if (idx >= 0 && preferHyphenatedBrand(s, bucket[idx])) bucket[idx] = s
      else if (idx >= 0 && preferGluedHepburn(s, bucket[idx])) bucket[idx] = s
      return
    }
    seen.add(key)
    bucket.push(s)
  }
  /** @type {string[]} */
  const preferred = []
  /** @type {string[]} */
  const other = []
  for (const k of preferredKeys) {
    if (titles[k]) push(titles[k], preferred)
  }
  for (const [k, v] of Object.entries(titles)) {
    if (preferredKeys.includes(k)) continue
    // Skip CJK / Arabic / Cyrillic locale keys — including latin romanizations
    // (e.g. Korean "Sin-ui Tap") that almost never appear on Nyaa.
    if (/^(ja|ko|zh|th|ar|ru|x-kot|x-zht)/i.test(k)) continue
    // Skip other localized European translations for search — they produce
    // useless Nyaa stems (e.g. "kuldetes", "misiunea" for Mission: Yozakura Family).
    if (/^(cs|sk|pl|hu|ro|es|pt|fr|de|it|nl|sv|no|da|fi|tr|uk|bg|hr|sr|sl|el|he|id|vi|ms|lt|lv|et)/i.test(k)) continue
    push(v, other)
  }
  // Prefer readable scene titles over cryptic single-token nicknames (e.g. "nigoriri"
  // / "kanokari s3" before "Rent-a-Girlfriend"), then shorter stems within each tier.
  const byLen = (a, b) => {
    const aCryptic = isCrypticSearchNick(a)
    const bCryptic = isCrypticSearchNick(b)
    if (aCryptic !== bCryptic) return aCryptic ? 1 : -1
    return a.length - b.length || a.localeCompare(b)
  }
  return [...preferred.sort(byLen), ...other.sort(byLen)]
}

/**
 * Alternate forms: full title, without (TV), primary before subtitle separator,
 * and distinctive short tails (Dodge Danko, 100-nin no Kanojo).
 * @param {string} title
 * @returns {string[]}
 */
export function titleStems (title) {
  const raw = String(title || '').trim()
  if (!raw) return []
  const noTv = stripTvMarker(raw)

  /** @type {string[]} */
  const ordered = []
  const seen = new Set()
  const push = (t) => {
    const s = String(t || '').trim()
    if (!s || seen.has(s)) return
    seen.add(s)
    ordered.push(s)
  }

  // Prefer pre-colon / pre-comma head first — Nyaa AND-search fails on full AL romaji
  const parts = (noTv || raw).split(SUBTITLE_SPLIT_RE).map((p) => p.trim()).filter(Boolean)
  let usedHead = false
  if (parts.length >= 2) {
    const head = parts[0]
    const rest = parts.slice(1).join(' ')
    if (head.length >= 6 && rest.length >= 4 && isLatinSearchable(head)) {
      // Enrich short heads with the start of the subtitle (Grow Up Show + Himawari…)
      const allRest = rest.split(/\s+/).filter(Boolean)
      // Avoid mid-phrase cuts ("Let's Meet at" ← Sea); extend past trailing
      // prepositions and short JP particles ("Itsuka Ano Umi" ← de).
      let restWords = allRest.slice(0, 3)
      while (
        restWords.length >= 3 &&
        restWords.length < allRest.length &&
        /^(?:the|a|an|of|and|or|to|for|in|on|at|by|as|with|from|de|no|wo|o|ga|ni|wa|to)$/i.test(
          restWords[restWords.length - 1] || ''
        )
      ) {
        restWords = allRest.slice(0, restWords.length + 1)
      }
      // If the *next* leftover token is a short JP particle, keep it too.
      if (
        restWords.length < allRest.length &&
        /^(?:de|no|wo|o|ga|ni|wa|to)$/i.test(allRest[restWords.length] || '')
      ) {
        restWords = allRest.slice(0, restWords.length + 1)
      }
      if (restWords.length && restWords.some((w) => w.length >= 4)) {
        const enriched = `${head} ${restWords.join(' ')}`.trim()
        if (isLatinSearchable(enriched)) push(enriched)
        // Keep trailing dash-arc labels ("… - SOTSU") that are their own subtitle
        // segment — not the last word of a long comma subtitle (Eiyuuou, Bu wo…).
        const lastSeg = parts[parts.length - 1]
        const arcTail = allRest[allRest.length - 1]
        if (
          lastSeg &&
          !/\s/.test(lastSeg) &&
          allRest.length > 3 &&
          arcTail &&
          foldAlnum(lastSeg) === foldAlnum(arcTail) &&
          !restWords.some((w) => foldAlnum(w) === foldAlnum(arcTail)) &&
          foldAlnum(arcTail).length >= 3 &&
          foldAlnum(arcTail).length <= 12
        ) {
          const withArc = `${enriched} ${arcTail}`.trim()
          if (isLatinSearchable(withArc)) push(withArc)
        }
      }
      push(head)
      usedHead = true
    }
  }

  // Distinctive short tails only when there is no subtitle head
  // (otherwise tails like "Majutsushi Boukenroku" steal the primary stem)
  if (!usedHead) {
    for (const t of distinctiveTitleTails(noTv || raw)) push(t)
  } else {
    // Still pick embedded patterns like "100-nin no Kanojo" from the full line
    const nin = (noTv || raw).match(/\b(\d[\d,]*-nin\s+no\s+[A-Za-z][A-Za-z'-]*)\b/i)
    if (nin?.[1] && isLatinSearchable(nin[1])) push(nin[1])
  }

  push(raw)
  if (noTv) push(noTv)
  return ordered
}

/**
 * Short distinctive suffixes humans type into Nyaa (“Dodge Danko”, “100-nin no Kanojo”).
 * Only for long titles — never invent weak tails from English generics.
 * @param {string} title
 * @returns {string[]}
 */
export function distinctiveTitleTails (title) {
  const raw = String(title || '').trim()
  if (!raw) return []
  /** @type {string[]} */
  const out = []
  const seen = new Set()
  const push = (t) => {
    const s = String(t || '').trim()
    if (!s || !isLatinSearchable(s)) return
    const key = foldAlnum(s)
    if (!key || key.length < 8 || key.length > 28 || seen.has(key)) return
    seen.add(key)
    out.push(s)
  }

  const nin = raw.match(/\b(\d[\d,]*-nin\s+no\s+[A-Za-z][A-Za-z'-]*)\b/i)
  if (nin?.[1]) push(nin[1])

  const words = raw
    .replace(/[!?.,/\\[\](){}]/g, ' ')
    .split(/[\s_/]+/)
    .map((w) => w.trim())
    .filter(Boolean)

  // Single distinctive last token (yumemita) after a short / stylized brand prefix.
  // Morphology only: length, ALLCAPS / mixed-caps branding — never franchise name lists.
  // Multi-word lowercase titles ("Otome Kaijuu Caramelise") keep the full stem, not the last word.
  if (words.length >= 2 && words.length <= 3 && foldAlnum(raw).length >= 14) {
    let last = words[words.length - 1]
    if (/^(?:II|III|IV|V|VI|VII|VIII|IX|X|S?\d{1,2})$/i.test(last) && words.length >= 3) {
      last = words[words.length - 2]
    }
    const prefix = words.slice(0, words[words.length - 1] === last ? -1 : -2)
    const alnum = (w) => String(w || '').replace(/[^A-Za-z0-9]/g, '')
    /** Short tokens or stylized brands (BanG, AKB, LiSA). */
    const brandish = (w) => {
      const clean = alnum(w)
      if (!clean) return false
      if (clean.length <= 4) return true
      if (/^[A-Z0-9]{2,}$/.test(clean)) return true
      const letters = clean.replace(/[^A-Za-z]/g, '')
      if (letters.length < 3) return false
      const upper = [...letters].filter((c) => c >= 'A' && c <= 'Z').length
      return upper / letters.length >= 0.5
    }
    const shortPrefix = (w) => alnum(w).length <= 6
    const structuralLast = /^(?:season|special|movie|series|part|cour|ova|ona|adventure)$/i
    if (
      last.length >= 8 &&
      prefix.length >= 1 &&
      prefix.length <= 2 &&
      prefix.some(brandish) &&
      prefix.every(shortPrefix) &&
      !structuralLast.test(last)
    ) {
      push(last)
    }
  }

  // Already short enough for Nyaa — don't invent a weaker 2-word tail
  if (foldAlnum(raw).length < 22) return out

  // Function words + structural tokens only (no franchise / genre denylists).
  const weak = new Set([
    'no', 'wa', 'wo', 'ga', 'o', 'to', 'ni', 'de', 'the', 'of', 'a', 'an', 'and', 'in',
    'season', 'part', 'cour', 'series', 'movie', 'special', 'ova', 'ona',
    'world', 'another', 'girl', 'girls', 'boy', 'boys', 'love', 'story'
  ])
  let w = [...words]
  // Strip trailing season markers (and the word "Season"/"Part" before a number)
  for (;;) {
    if (!w.length) break
    const last = w[w.length - 1]
    if (/^(?:II|III|IV|V|VI|VII|VIII|IX|X|S?\d{1,2})$/i.test(last)) {
      w = w.slice(0, -1)
      continue
    }
    if (/^(?:season|part|cour)$/i.test(last)) {
      w = w.slice(0, -1)
      continue
    }
    break
  }
  // 2-word tails only when a Japanese particle bridges the long prefix
  // (Honoo no Toukyuujo Dodge Danko). Blocks Re:Zero → "Isekai Seikatsu".
  if (w.length >= 5) {
    const before = w.slice(0, -2)
    const hasParticleBridge = before.some((x) => /^(?:no|wo|o|ga)$/i.test(x))
    if (hasParticleBridge) {
      const tail2 = w.slice(-2).join(' ')
      const parts = tail2.split(/\s+/)
      if (
        parts.length === 2 &&
        parts.every((p) => p.length >= 4) &&
        !parts.some((p) => weak.has(p.toLowerCase()))
      ) {
        push(tail2)
      }
    }
  }
  return out
}

/**
 * Fansub spelling drift for Nyaa search (Caramelise ↔ Carameliser).
 * @param {string} stem
 * @returns {string[]}
 */
export function searchSpellingVariants (stem) {
  const s = String(stem || '').trim()
  if (!s) return []
  /** @type {string[]} */
  const out = [s]
  const push = (v) => {
    const t = String(v || '').trim()
    if (t && t !== s && !out.includes(t)) out.push(t)
  }
  // Caramelise ↔ Carameliser (Nyaa). Do NOT rewrite paradise/precise/promise.
  if (
    /\b([a-z]{3,}[lnmc])ise\b/i.test(s) &&
    !/\b([a-z]{3,}[lnmc])iser\b/i.test(s) &&
    !/\b(?:paradise|precise|promise|premise|surmise|expertise)\b/i.test(s)
  ) {
    push(s.replace(/\b([a-z]{3,}[lnmc])ise\b/gi, '$1iser'))
  }
  if (/\b([a-z]{3,}[lnmc])iser\b/i.test(s)) {
    push(s.replace(/\b([a-z]{3,}[lnmc])iser\b/gi, '$1ise'))
  }
  if (/\b([a-z]{3,})ize\b/i.test(s)) {
    push(s.replace(/\b([a-z]{3,})ize\b/gi, '$1ise'))
  }
  // Restore title decimals lost to foldPunctuation ("2 5 dimensional…" → "2.5 dimensional…")
  const spacedDec = /^(\d+)\s+(\d)\s+(.+)$/.exec(s)
  if (spacedDec) {
    push(`${spacedDec[1]}.${spacedDec[2]} ${spacedDec[3]}`)
  }
  for (const v of artisticMoraJoinVariants(s)) push(v)
  for (const v of romajiSyllableJoinVariants(s)) push(v)
  for (const v of romajiHyphenSplitVariants(s)) push(v)
  for (const v of romajiIroGlueVariants(s)) push(v)
  for (const v of romajiCompoundSpaceVariants(s)) push(v)
  // Hepburn mora glue: "Hyou-ka" / "hyou ka" → "hyouka" (Nyaa); not EX-ARM
  const MORA =
    /^(?:ka|ki|ku|ke|ko|sa|shi|su|se|so|ta|chi|tsu|te|to|na|ni|nu|ne|no|ha|hi|fu|he|ho|ma|mi|mu|me|mo|ya|yu|yo|ra|ri|ru|re|ro|wa|wo|n|ga|gi|gu|ge|go|za|ji|zu|ze|zo|da|de|do|ba|bi|bu|be|bo|pa|pi|pu|pe|po)$/i
  if (/^[A-Za-z]{2,6}-[a-z]{1,4}$/i.test(s)) {
    const [, a, b] = /^([A-Za-z]{2,6})-([a-z]{1,4})$/i.exec(s) || []
    if (a && b && MORA.test(b) && !/^[A-Z0-9]+$/.test(a)) push(a + b)
  }
  {
    const toks = s.split(/\s+/).filter(Boolean)
    if (
      toks.length === 2 &&
      MORA.test(toks[1]) &&
      foldAlnum(toks[0]).length >= 3 &&
      foldAlnum(toks[0]).length <= 6
    ) {
      push(`${toks[0]}${toks[1]}`)
    }
  }
  return out
}

/**
 * Collect prioritized latin titles for search + broader set for match.
 * Never includes native/CJK for search.
 * @param {{ title?: { romaji?: string | null, english?: string | null, userPreferred?: string | null, native?: string | null }, synonyms?: string[] } | null | undefined} media
 * @param {{ titleOverrides?: string[] }} [perShow]
 * @param {{ mappingTitles?: string[] }} [opts]
 * @returns {{
 *   searchPriority: string[],
 *   matchTitles: string[]
 * }}
 */
export function collectTitleSources (media, perShow = {}, opts = {}) {
  const overrides = (perShow.titleOverrides || []).map(String).map((s) => s.trim()).filter(Boolean)
  const mappingTitles = (opts.mappingTitles || []).map(String).map((s) => s.trim()).filter(Boolean)
  const romaji = media?.title?.romaji ? String(media.title.romaji).trim() : ''
  const english = media?.title?.english ? String(media.title.english).trim() : ''
  const userPreferred = media?.title?.userPreferred ? String(media.title.userPreferred).trim() : ''
  const synonyms = (media?.synonyms || []).map(String).map((s) => s.trim()).filter(Boolean)

  /** Search order: overrides → romaji → english → ani.zip en/x-jat → latin synonyms → userPreferred */
  /** @type {string[]} */
  const searchPriority = []
  const seen = new Set()

  function pushSearch (t) {
    if (!isLatinSearchable(t)) return
    const key = foldAlnum(t)
    if (!key || key.length < 4) return
    const idx = searchPriority.findIndex((x) => foldAlnum(x) === key)
    if (idx >= 0) {
      // Same letters: keep denser compound ("Gentoushou" over "Gentou Shou")
      if (preferDenserTitle(t, searchPriority[idx])) searchPriority[idx] = t
      else if (preferHyphenatedBrand(t, searchPriority[idx])) searchPriority[idx] = t
      else if (preferDashArcTitle(t, searchPriority[idx])) searchPriority[idx] = t
      else if (preferGluedHepburn(t, searchPriority[idx])) searchPriority[idx] = t
      return
    }
    seen.add(key)
    searchPriority.push(t)
  }

  /** @param {string} t */
  const arcFranchiseHead = (t) => {
    const s = String(t || '')
    if (!/[?？:：]\s*\S/.test(s)) return ''
    return foldAlnum(s.split(/[?？:：]/)[0] || '')
  }
  const alArcHeads = [romaji, english]
    .map(arcFranchiseHead)
    .filter((h) => h.length >= 4)

  for (const t of overrides) pushSearch(t)
  // ani.zip en/x-jat before long AniList romaji (shorter scene stems for Nyaa),
  // except colon-arc mappings that share a franchise head with AL — those often use
  // alternate romanizations (Fuyuin vs Touin) while Erai indexes the AL English arc
  // ("Arknights - Perish in Frost").
  /** @type {string[]} */
  const metaMappings = []
  /** @type {string[]} */
  const deferredArcMappings = []
  for (const t of mappingTitles) {
    if (isMetaSearchStem(t)) {
      metaMappings.push(t)
      continue
    }
    const head = arcFranchiseHead(t)
    if (head && alArcHeads.includes(head)) deferredArcMappings.push(t)
    else pushSearch(t)
  }
  // Official English arc titles before romaji when present (Erai scene lines).
  // Detect via colon-arc + English function words only — never franchise-specific
  // content words (keeps Arknights "Perish in Frost" via "in", not a perish/frost list).
  const enArc =
    english &&
    /[?？:：]\s*\S/.test(english) &&
    /\b(?:the|of|in|and|a|an|to|for|with|from|into|your)\b/i.test(english)
  if (enArc) {
    pushSearch(english)
    pushSearch(romaji)
  } else {
    pushSearch(romaji)
    pushSearch(english)
  }
  for (const t of deferredArcMappings) pushSearch(t)
  for (const t of synonyms) pushSearch(t)
  pushSearch(userPreferred)
  for (const t of metaMappings) pushSearch(t)

  /** Match set: all latin sources (still no CJK — Nyaa releases are latin). */
  /** @type {Set<string>} */
  const matchTitles = new Set()
  for (const t of [...overrides, ...mappingTitles, romaji, english, ...synonyms, userPreferred]) {
    if (isLatinSearchable(t)) matchTitles.add(t)
  }

  return {
    searchPriority,
    matchTitles: [...matchTitles]
  }
}

/**
 * Expand one raw title into folded match keys + ranked search query stems.
 * Match keys keep bare forms for resolve; search stems omit bare season-1 when season > 1.
 * @param {string} raw
 * @param {{ seasonHint?: number }} [opts]
 * @returns {{ matchKeys: string[], queryStems: string[] }}
 */
function expandOne (raw, opts = {}) {
  /** @type {Set<string>} */
  const matchKeys = new Set()
  /** @type {string[]} */
  const queryStems = []
  const forcedSeason = Number(opts.seasonHint)
  const seasonKnown = Number.isFinite(forcedSeason) && forcedSeason > 1

  for (const stem of titleStems(raw)) {
    if (!isLatinSearchable(stem)) continue
    matchKeys.add(stem)

    const { body, season } = stripSeasonWords(stem)
    const seasonNum = seasonKnown ? forcedSeason : (opts.seasonHint || season)
    if (body && isLatinSearchable(body)) matchKeys.add(body)

    const punct = foldPunctuation(stem)
    const particle = foldParticles(stem)
    const compact = compactCompounds(stem)
    const bodyParticle = foldParticles(body || stem)
    const bodyCompact = compactCompounds(body || stem)
    const alnum = foldAlnum(stem)

    for (const v of [punct, particle, compact, bodyParticle, bodyCompact, alnum]) {
      if (v && v.length >= 4) matchKeys.add(v)
    }

    // Search stems: readable (spaced) forms — Nyaa tokenizes on spaces.
    // When season > 1, only emit S{n} / Roman stems so we don't also hit season-1 releases.
    const primary = (bodyParticle || particle || punct).trim()
    /** @param {string} q */
    const pushQuery = (q) => {
      for (const v of searchSpellingVariants(q)) {
        if (!v) continue
        // Single-token brands (Keijo) are under 6 chars after "!!!!!!!!" strip
        const toks = String(v).trim().split(/\s+/).filter(Boolean)
        const alnum = foldAlnum(v)
        if (v.length >= 6 || (toks.length === 1 && alnum.length >= 5)) queryStems.push(v)
      }
    }
    if (seasonNum && seasonNum > 1) {
      const base = (bodyParticle || particle || primary).trim()
      const ord = seasonOrdinalLabel(seasonNum)
      /** @param {string} stemBase */
      const pushSeasonForms = (stemBase) => {
        if (!stemBase || stemBase.length < 6) return
        // Erai / AL: "Title 2nd Season" — must be searchable, not only S2/II
        if (ord) {
          pushQuery(`${stemBase} ${ord} Season`)
          matchKeys.add(`${stemBase} ${ord} Season`)
          // Match-only alias; skip as a separate Nyaa stem (burns the 4-query budget)
          matchKeys.add(`${stemBase} Season ${seasonNum}`)
        } else {
          pushQuery(`${stemBase} Season ${seasonNum}`)
          matchKeys.add(`${stemBase} Season ${seasonNum}`)
        }
        // Scene / SubsPlease: S{n}
        pushQuery(`${stemBase} S${seasonNum}`)
        matchKeys.add(`${stemBase} S${seasonNum}`)
        const roman = INT_TO_ROMAN[seasonNum]
        if (roman) {
          matchKeys.add(`${stemBase} ${roman}`)
          // Always search Roman — Erai often indexes "II" not "2nd Season" (Gaikotsu).
          pushQuery(`${stemBase} ${roman}`)
        }
      }
      // Arc subtitle titles already isolate the season — Erai uses the arc body
      // without "2nd Season" / S{n}:
      // - colon/question arcs (Science Future / of the Dead)
      // - slash franchise arcs (Fate/kaleid …)
      // - season-coded tokens (2wei / zwei / 3rei / drei — Prisma Illya)
      // - dash-arc sequels (Higurashi: When They Cry - SOTSU)
      // - ALLCAPS arc tails (Noragami ARAGOTO)
      // - xx / ×× season marks (Kakegurui ××)
      const declaredSeason = stripSeasonWords(raw).season
      const partNum = partSplitNumber(raw)
      const seasonCodedArc = /\b(?:2wei|zwei|3rei|drei)\b/i.test(raw)
      const dashArcTok = String(raw).match(
        /\s[-–—]\s*([A-Za-z][A-Za-z0-9']{2,15})[!?.…]*\s*$/
      )?.[1]
      const dashArc = !!dashArcTok
      const xxSeasonMark = /\bxx\b/i.test(base) || /××/.test(String(raw || ''))
      // AL often writes named sequels as "Franchise ARCNANE" (Noragami ARAGOTO).
      const allCapsArcTok = String(raw)
        .split(/\s+/)
        .filter(Boolean)
        .map((t) => t.replace(/[^A-Za-z]/g, ''))
        .find((t) => /^[A-Z]{4,12}$/.test(t) && !/^(?:SEASON|PART|COUR|MOVIE)$/i.test(t))
      const allCapsArc =
        !!allCapsArcTok &&
        foldAlnum(base).includes(foldAlnum(allCapsArcTok)) &&
        base.split(/\s+/).filter(Boolean).length >= 2
      const isColonArc =
        !declaredSeason &&
        (/[?？:：]\s*\S/.test(raw) ||
          /\/\s*\S/.test(raw) ||
          seasonCodedArc ||
          dashArc ||
          allCapsArc) &&
        base.split(/\s+/).filter(Boolean).length >= (allCapsArc ? 2 : 3) &&
        // Franchise-head stems from dash splits ("Bear" from "Bear - Punch!") must
        // still get S{n}; only the arc-bearing body stays bare for Erai.
        (!dashArcTok || foldAlnum(base).includes(foldAlnum(dashArcTok)))
      if (xxSeasonMark && !declaredSeason) {
        // "Kakegurui xx" → franchise season forms (Erai: Kakegurui 2nd Season)
        const xxBody = base.replace(/\bxx\b/gi, ' ').replace(/\s+/g, ' ').trim()
        if (xxBody && foldAlnum(xxBody).length >= 6) {
          pushQuery(`${xxBody} xx`)
          matchKeys.add(`${xxBody} xx`)
          pushSeasonForms(xxBody)
        } else {
          pushSeasonForms(base)
        }
      } else if (isColonArc) {
        pushQuery(base)
        matchKeys.add(base)
        // Distinctive short arc tails for long Fate/Prisma-style dumps
        if (seasonCodedArc) {
          const toks = base.split(/\s+/).filter(Boolean)
          if (toks.length >= 4) {
            const mid = toks.slice(-4).join(' ')
            if (foldAlnum(mid).length >= 12) pushQuery(mid)
          }
          const tail = toks.slice(-2).join(' ')
          if (/\b(?:2wei|zwei|3rei|drei)\b/i.test(tail) && foldAlnum(tail).length >= 8) {
            pushQuery(tail)
          }
        }
        // Colon + trailing season digit ("Kakegurui: Compulsive Gambler 2"):
        // Erai indexes franchise "Kakegurui 2nd Season", not the long English bare.
        const trailNum = base.match(/^(.+?)\s+(\d{1,2})$/)
        if (
          trailNum &&
          Number(trailNum[2]) === seasonNum &&
          foldAlnum(trailNum[1]).length >= 16
        ) {
          const head = String(raw).split(/[:：]/)[0].trim()
          const headBody = (stripSeasonWords(foldParticles(foldPunctuation(head))).body || head)
            .replace(/\s+/g, ' ')
            .trim()
          if (headBody && foldAlnum(headBody).length >= 6) pushSeasonForms(headBody)
        }
      } else {
        // "PSYCHO-PASS 2" already carries the season digit — keep bare for Erai and
        // fan season forms off the franchise head (avoid "psycho pass 2 S2").
        const trailNum = base.match(/^(.+?)\s+(\d{1,2})$/)
        const trailSeason =
          trailNum &&
          !declaredSeason &&
          Number(trailNum[2]) === seasonNum &&
          foldAlnum(trailNum[1]).length >= 6
            ? trailNum[1].trim()
            : ''
        if (trailSeason) {
          pushQuery(base)
          matchKeys.add(base)
          pushSeasonForms(trailSeason)
        } else {
          pushSeasonForms(base)
          if (bodyCompact && bodyCompact !== base) pushSeasonForms(bodyCompact)
        }
      }
      // Part/Cour 2+ on multi-token arc bodies (New World Part 2) — not franchise
      // heads ("Dr. Stone Season 3 Part 2" → body "dr stone").
      if (
        partNum != null &&
        partNum > 1 &&
        base &&
        base.split(/\s+/).filter(Boolean).length >= 3
      ) {
        pushQuery(`${base} Part ${partNum}`)
        pushQuery(`${base} Cour ${partNum}`)
        matchKeys.add(`${base} Part ${partNum}`)
        matchKeys.add(`${base} Cour ${partNum}`)
      }
    } else {
      if (primary) pushQuery(primary)
      if (bodyCompact && bodyCompact !== primary) pushQuery(bodyCompact)
    }
  }

  return { matchKeys: [...matchKeys], queryStems }
}

/**
 * Drop longer queries that only extend a shorter kept stem (same season tag).
 * Keeps "gaikotsu kishi sama S2" and drops "... tadaima isekai ... S2".
 * Does not let ultra-short heads ("grow up show") erase distinctive longer stems.
 * @param {string[]} queries
 * @param {{ namedArcTails?: Set<string> }} [opts]
 * @returns {string[]}
 */
function dropSupersetSearchQueries (queries, opts = {}) {
  const namedArcTails = opts.namedArcTails instanceof Set ? opts.namedArcTails : new Set()
  const byLen = [...queries].sort((a, b) => foldAlnum(a).length - foldAlnum(b).length)
  /** @type {string[]} */
  const kept = []
  for (const q of byLen) {
    const { body } = stripSeasonWords(q)
    const bodyKey = foldAlnum(body || q)
    if (!bodyKey) continue
    const isSuperset = kept.some((k) => {
      const { body: kb } = stripSeasonWords(k)
      const kBody = foldAlnum(kb || k)
      if (!(bodyKey.startsWith(kBody) && bodyKey.length > kBody.length)) return false
      // Keep near-equal spelling variants (caramelise ↔ carameliser)
      if (bodyKey.length - kBody.length <= 3) return false
      // Cryptic nicks ("kokoroco") must not erase readable titles ("kokoro connect")
      if (isCrypticSearchNick(k) && !isCrypticSearchNick(q)) return false
      // Year-only extensions are intentional Nyaa stems ("Sorairo Utility 2025")
      if (hasYearSearchTag(q) && !hasYearSearchTag(k)) {
        const qNoYear = foldAlnum(String(body || q).replace(/\b(?:19|20)\d{2}\b/g, ''))
        if (qNoYear === kBody) return false
      }
      // Short/generic heads must not erase longer distinctive stems
      const shortToks = String(kb || k).trim().split(/\s+/).filter(Boolean).length
      if ((shortToks < 3 || kBody.length < 12) && bodyKey.length - kBody.length > 6) return false
      // Named dash/colon arc labels ("… sotsu") isolate sequels — keep them.
      const qToks = String(body || q).trim().split(/\s+/).filter(Boolean)
      const kToks = String(kb || k).trim().split(/\s+/).filter(Boolean)
      if (qToks.length === kToks.length + 1) {
        const extra = foldAlnum(qToks[qToks.length - 1] || '')
        if (namedArcTails.has(extra)) return false
      }
      return true
    })
    if (isSuperset) continue
    kept.push(q)
  }
  return queries.filter((q) => kept.includes(q))
}

/**
 * Rank search stems: prefer specific mid-length titles over ultra-short heads
 * and over full AL romaji dumps. 2-token proper tails (Dodge Danko) stay first-class.
 * @param {string} q
 * @returns {[number, number]}
 */
function searchStemRank (q) {
  const body = stripSeasonWords(q).body || q
  const toks = String(body).trim().split(/\s+/).filter(Boolean)
  const len = foldAlnum(body).length
  // band 0 = good, 1 = weak-short, 2 = tiny / meta nickname / cryptic nick
  let band = 0
  if (isMetaSearchStem(q) || isCrypticSearchNick(q) || isTruncatedArcStem(q)) band = 2
  else if (len < 8) band = 2
  // Distinctive single tokens (yumemita) and 2-token tails (Dodge Danko)
  else if (toks.length === 1 && len >= 8) band = 0
  else if (toks.length === 2 && toks.every((t) => t.length >= 4)) band = 0
  else if (toks.length < 3 || len < 12) band = 1
  // Slight preference for year-tagged scene stems when otherwise equal —
  // but not weak crumbs ("alchemist 2009").
  const yearBoost = hasYearSearchTag(q) && !isWeakYearStem(q) ? -1 : 0
  return [band, yearBoost, len]
}

/**
 * Prefer stems that came from earlier forSearch / searchPriority titles
 * (ani.zip en/x-jat before long AniList romaji dumps).
 * @param {string} q
 * @param {string[]} searchList
 * @returns {number}
 */
function searchStemOrigin (q, searchList) {
  const body = foldAlnum(stripSeasonWords(q).body || q)
  if (!body) return searchList.length + 1
  let best = searchList.length
  for (let i = 0; i < searchList.length; i++) {
    const src = foldAlnum(stripSeasonWords(searchList[i]).body || searchList[i])
    if (!src || src.length < 4) continue
    if (body === src) {
      best = Math.min(best, i)
      continue
    }
    // Short nick of a longer source ("kokoroco" ⊂ "kokoro connect")
    if (src.startsWith(body) && src.length > body.length) {
      best = Math.min(best, i)
      continue
    }
    // Near spelling only — do NOT let movie extensions ("oshi no ko mother…")
    // inherit the franchise title's early searchPriority index.
    if (body.startsWith(src) && body.length - src.length <= 3) {
      best = Math.min(best, i)
    }
  }
  return best
}

/**
 * Build search / match variants from prioritized latin titles.
 * @param {string[]} rawTitles  Prefer collectTitleSources().searchPriority / matchTitles
 * @param {{ seasonHint?: number, forSearch?: string[] }} [opts]
 * @returns {{ titles: string[], searchQueries: string[] }}
 */
export function expandTitleVariants (rawTitles, opts = {}) {
  /** @type {Set<string>} */
  const titles = new Set()
  /** @type {string[]} */
  const orderedQueries = []
  const seenQuery = new Set()
  const seasonHint = Number(opts.seasonHint)
  const seasonKnown = Number.isFinite(seasonHint) && seasonHint > 1
  // Fewer queries when season-tagged — each stem can fan out into API hits.
  // Allow room for S{n} + Roman (II) of the primary stem, plus one alt title.
  // Season >1 keeps S{n} + ordinal + Roman (+ english alts) in the stem pool.
  // Fewer queries when season-tagged — each stem can fan out into API hits.
  // Season 1 needs room for english + romaji + one alt (not squeezed to 4).
  // Season >1 keeps S{n} + ordinal + Roman (+ english alts) in the stem pool.
  const maxQueries = seasonKnown ? 8 : 6

  const searchList = (opts.forSearch?.length ? opts.forSearch : rawTitles)
    .filter(isLatinSearchable)
  // Dash-English may be fold-deduped out of forSearch ("Bear Punch!" vs "Bear - Punch!")
  // but match titles still carry the dash form Erai/named-arc detection needs.
  const namedArcTails = seasonKnown
    ? collectNamedArcTails([...searchList, ...(rawTitles || [])])
    : new Set()

  /** @param {string} q */
  const pushOrderedQuery = (q) => {
    const key = searchQueryDedupeKey(q)
    if (!key || foldAlnum(q).length < 5) return
    if (!isLatinSearchable(q) && !/^[a-z0-9. \-]+$/i.test(q)) return
    if (CJK_RE.test(q)) return
    if (seenQuery.has(key)) {
      // Prefer "2.5 dimensional…" over folded "2 5 dimensional…" for Nyaa.
      // Prefer compound romaji over syllable-spaced duplicates.
      const idx = orderedQueries.findIndex((prev) => searchQueryDedupeKey(prev) === key)
      if (idx >= 0) {
        const prev = orderedQueries[idx]
        if (/\d+\.\d+/.test(q) && !/\d+\.\d+/.test(prev)) orderedQueries[idx] = q
        else if (preferNyaaSplitForm(q, prev)) orderedQueries[idx] = q
        else if (preferDenserTitle(q, prev)) orderedQueries[idx] = q
        else if (preferHyphenatedBrand(q, prev)) orderedQueries[idx] = q
        else if (preferGluedHepburn(q, prev)) orderedQueries[idx] = q
        // Hepburn join of artistic mora spacing ("Sora no Woto" over "So Ra No Wo To")
        else if (
          foldAlnum(q) === foldAlnum(prev) &&
          (() => {
            const qt = String(q).trim().split(/\s+/).filter(Boolean)
            const pt = String(prev).trim().split(/\s+/).filter(Boolean)
            return (
              qt.length >= 2 &&
              qt.length < pt.length &&
              pt.length >= 4 &&
              pt.filter((t) => t.length <= 2).length >= Math.ceil(pt.length * 0.6) &&
              qt.every((t) => t.length >= 2)
            )
          })()
        ) {
          orderedQueries[idx] = q
        }
        // Spaced brand fold of a hyphen title ("ex arm" from EX-ARM) beats glued "exarm"
        else if (
          foldAlnum(q) === foldAlnum(prev) &&
          foldAlnum(q).length <= 10 &&
          String(q).trim().split(/\s+/).filter(Boolean).length === 2 &&
          String(prev).trim().split(/\s+/).filter(Boolean).length === 1 &&
          String(q)
            .trim()
            .split(/\s+/)
            .every((t) => t.length >= 2 && t.length <= 4)
        ) {
          orderedQueries[idx] = q
        }
        // Same syllabic-n key: prefer shorter ("Enen" over "Enn Enn")
        else if (foldAlnum(q).length < foldAlnum(prev).length) orderedQueries[idx] = q
      }
      return
    }
    seenQuery.add(key)
    orderedQueries.push(q)
  }

  for (const raw of searchList) {
    const { matchKeys, queryStems } = expandOne(raw, opts)
    for (const k of matchKeys) titles.add(k)
    for (const q of queryStems) pushOrderedQuery(q)
  }

  // English dash/colon arcs ("… - SOTSU") → bare romaji bodies without forced S{n}.
  // Romaji titles rarely carry the dash, so promote from the shared arc tail.
  // Also two-token Franchise+Arc (Noragami Aragoto) when the arc tail is known.
  if (namedArcTails.size) {
    for (const raw of searchList) {
      if (stripSeasonWords(raw).season) continue
      const folded = foldParticles(foldPunctuation(raw)).replace(/\s+/g, ' ').trim()
      const body = (stripSeasonWords(folded).body || folded).replace(/\s+/g, ' ').trim()
      const toks = body.split(/\s+/).filter(Boolean)
      if (toks.length < 2) continue
      const last = foldAlnum(toks[toks.length - 1] || '')
      if (!namedArcTails.has(last)) continue
      pushOrderedQuery(body)
      titles.add(body)
    }
  }

  // Also expand any extra match-only titles (should already be latin)
  for (const raw of rawTitles.filter(Boolean)) {
    if (!isLatinSearchable(raw)) continue
    const { matchKeys } = expandOne(raw, opts)
    for (const k of matchKeys) titles.add(k)
  }

  let searchQueries = dropSupersetSearchQueries(
    orderedQueries.filter((q) => foldAlnum(q).length >= 5),
    { namedArcTails }
  )
  // Prefer non-meta / non-cryptic / non-subtitle-junk stems, year tags, Erai ordinals, …
  const stemPool = searchQueries
  searchQueries = [...searchQueries]
    .sort((a, b) => {
      const shortTitleKeys = new Set(
        searchList
          .map((t) => {
            const toks = String(t || '')
              .trim()
              .split(/\s+/)
              .filter(Boolean)
            if (toks.length !== 1) return ''
            if (stripSeasonWords(t).season) return ''
            const k = foldAlnum(t)
            return k.length >= 4 && k.length < 10 ? k : ''
          })
          .filter(Boolean)
      )
      /** @param {string} q */
      const demote = (q) => {
        if (isMetaSearchStem(q) || isSubtitleJunkStem(q) || isTruncatedArcStem(q)) return 1
        if (isRomanceLocaleStem(q)) return 1
        if (isWeakYearStem(q)) return 1
        if (isCompoundSuffixStem(q, stemPool)) return 1
        if (isDescriptiveExtensionStem(q, stemPool)) return 1
        if (isTranslationExtensionStem(q, stemPool)) return 1
        // Space-split English brands with a trailing season digit ("over lord 2")
        // lose to glued scene forms ("overlord II" / S2) — demote before season-form logic.
        {
          const raw = String(q || '').trim()
          const trail = raw.match(/^(.+?)\s+([2-9]\d?)$/i)
          if (trail && !/\bS\d{1,2}\b/i.test(raw) && !/\b(?:II|III|IV|V)\b/i.test(raw)) {
            const head = trail[1].trim()
            const parts = head.split(/\s+/).filter(Boolean)
            if (
              parts.length === 2 &&
              parts.every((t) => t.length >= 4) &&
              !/-/.test(head)
            ) {
              const glued = foldAlnum(parts.join(''))
              if (
                glued.length >= 6 &&
                stemPool.some((g) => {
                  const gb = String(stripSeasonWords(g).body || g).trim()
                  return (
                    foldAlnum(gb) === glued &&
                    gb.split(/\s+/).filter(Boolean).length === 1
                  )
                })
              ) {
                return 1
              }
            }
          }
        }
        // Long colon-English + trail digit ("… compulsive gambler 2") loses to franchise
        // season forms ("kakegurui 2nd Season") — must demote early (before origin).
        {
          const trail = String(stripSeasonWords(q).body || q).match(/^(.+?)\s+(\d{1,2})$/)
          if (
            trail &&
            foldAlnum(trail[1]).length >= 16 &&
            Number(trail[2]) >= 2 &&
            seasonSearchFormRank(q) >= 4
          ) {
            const body = foldAlnum(trail[1])
            if (
              stemPool.some((other) => {
                if (seasonSearchFormRank(other) >= 4) return false
                const ob = foldAlnum(stripSeasonWords(other).body || other)
                return ob.length >= 6 && ob.length <= 14 && body.startsWith(ob)
              })
            ) {
              return 1
            }
          }
        }
        // Prefer the season form used by AL/mapping titles:
        // "PSYCHO-PASS 2" → digit; "Date A Live II" → Roman (Erai indexes II).
        {
          const ROMAN_MAP = { II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10 }
          /** @type {'digit'|'roman'|''} */
          let primarySeasonForm = ''
          for (const t of searchList) {
            const s = String(t || '').trim()
            if (/\b(?:II|III|IV|V|VI|VII|VIII|IX|X)\b/i.test(s)) {
              primarySeasonForm = 'roman'
              break
            }
            if (/\s+[2-9]$|\s+1[0-9]$/.test(s) && !/[?？:：]/.test(s)) {
              primarySeasonForm = 'digit'
              break
            }
          }
          const sw = stripSeasonWords(q)
          const body = String(sw.body || '').trim()
          const romanTok = (String(q).match(/\b(II|III|IV|V|VI|VII|VIII|IX|X)\b/i) || [])[1]
          const sn =
            sw.season ||
            (romanTok ? ROMAN_MAP[romanTok.toUpperCase()] || 0 : 0)
          if (body && sn > 1 && primarySeasonForm) {
            const digitBare = `${body} ${sn}`
            const romanBare = INT_TO_ROMAN[sn] ? `${body} ${INT_TO_ROMAN[sn]}` : ''
            const hasDigitBare = stemPool.some((other) => {
              if (foldAlnum(other) !== foldAlnum(digitBare)) return false
              if (/\bS\d{1,2}\b/i.test(other)) return false
              if (/\b\d+(?:st|nd|rd|th)\s+season\b/i.test(other)) return false
              if (/\b(?:II|III|IV|V|VI|VII|VIII|IX|X)\b/i.test(other)) return false
              // "over lord 2" is not a real digit-season title when glued "overlord" exists
              const oRaw = String(stripSeasonWords(other).body || other).trim()
              const oHead = oRaw.replace(/\s+[2-9]\d?$/i, '').trim()
              const oParts = oHead.split(/\s+/).filter(Boolean)
              if (
                oParts.length === 2 &&
                oParts.every((t) => t.length >= 4) &&
                !/-/.test(oHead)
              ) {
                const glued = foldAlnum(oParts.join(''))
                if (
                  stemPool.some((g) => {
                    const gb = String(stripSeasonWords(g).body || g).trim()
                    return (
                      foldAlnum(gb) === glued &&
                      gb.split(/\s+/).filter(Boolean).length === 1
                    )
                  })
                ) {
                  return false
                }
              }
              return true
            })
            const hasRomanBare =
              !!romanBare &&
              stemPool.some(
                (other) =>
                  foldAlnum(other) === foldAlnum(romanBare) &&
                  /\b(?:II|III|IV|V|VI|VII|VIII|IX|X)\b/i.test(other)
              )
            const isSOrOrd =
              /\bS\d{1,2}\b/i.test(q) ||
              /\b\d+(?:st|nd|rd|th)\s+season\b/i.test(q) ||
              /\bseason\s+\d+\b/i.test(q)
            const isRomanForm = !!romanTok
            const isDigitForm =
              foldAlnum(q) === foldAlnum(digitBare) && !isSOrOrd && !isRomanForm
            if (primarySeasonForm === 'digit' && hasDigitBare && (isSOrOrd || isRomanForm)) {
              return 1
            }
            // Roman AL titles (Date A Live II): prefer II over digit / S2 / ordinal twins.
            if (primarySeasonForm === 'roman' && hasRomanBare && (isDigitForm || isSOrOrd)) {
              return 1
            }
          }
        }
        if (isCrypticSearchNick(q)) {
          // Short AL titles (Uzumaki, Mono, Beastars) are not budget-burning nicks —
          // but ani.zip glued prefix-nicks ("kokoroco" ⊂ "kokoro connect") still demote.
          const k = foldAlnum(stripSeasonWords(q).body || q)
          const toks = String(stripSeasonWords(q).body || q)
            .trim()
            .split(/\s+/)
            .filter(Boolean)
          if (toks.length === 1 && shortTitleKeys.has(k)) {
            const isGluedPrefixNick = stemPool.some((other) => {
              if (other === q || isCrypticSearchNick(other)) return false
              // Gloss extensions of this bare head are promotion signal, not proof of a nick
              if (isTranslationExtensionStem(other, stemPool)) return false
              if (isRomanceLocaleStem(other)) return false
              const oraw = String(stripSeasonWords(other).body || other).trim()
              const ok = foldAlnum(oraw)
              if (!(ok.startsWith(k) && ok.length > k.length + 3)) return false
              // Bare "uzumaki" + "uzumaki spirala" share the head token — keep bare.
              // Glued "kokoroco" + "kokoro connect" do not — demote the nick.
              const headTok = foldAlnum(oraw.split(/\s+/).filter(Boolean)[0] || '')
              return headTok !== k
            })
            if (isGluedPrefixNick) return 1
            // Dead ani.zip nick ("maogaku"): JP-particle franchise exists and the nick
            // does not appear inside any readable stem — demote so Erai romaji can lead.
            const deadSceneNick =
              k.length < 10 &&
              stemPool.some((other) => {
                if (isCrypticSearchNick(other)) return false
                const body = String(stripSeasonWords(other).body || other).trim()
                const ot = body.split(/\s+/).filter(Boolean)
                return ot.length >= 3 && /\b(?:no|wa|wo|ga|ni)\b/i.test(body)
              }) &&
              !stemPool.some((other) => {
                if (other === q || isCrypticSearchNick(other)) return false
                return foldAlnum(stripSeasonWords(other).body || other).includes(k)
              })
            if (deadSceneNick) return 1
            return 0
          }
          return 1
        }
        return 0
      }
      const ma = demote(a)
      const mb = demote(b)
      if (ma !== mb) return ma - mb
      // JP-particle colon-arc bares beat English franchise+subtitle season forms of
      // the same head (KanColle: Itsuka… vs KanColle Season 2: Let's Meet…).
      // Only when season>1 and an English season-tagged sibling shares the head —
      // do not promote every long romaji dump with "no/de/wo".
      const jpColonArcRank = (q) => {
        if (!seasonKnown) return 1
        const body = String(stripSeasonWords(q).body || q).trim()
        const toks = body.split(/\s+/).filter(Boolean)
        const head = foldAlnum(toks[0] || '')
        if (
          toks.length < 4 ||
          seasonSearchFormRank(q) < 4 ||
          head.length < 6 ||
          head.length > 12 ||
          !/\b(?:no|de|wo|ga|ni|wa)\b/i.test(toks.slice(1).join(' '))
        ) {
          return 1
        }
        const hasEnSeason = stemPool.some((other) => {
          if (seasonSearchFormRank(other) >= 4) return false
          const ob = String(stripSeasonWords(other).body || other).trim()
          const ot = ob.split(/\s+/).filter(Boolean)
          return (
            ot.length >= 4 &&
            foldAlnum(ot[0] || '') === head &&
            !/\b(?:no|de|wo|ga|ni|wa)\b/i.test(ob)
          )
        })
        return hasEnSeason ? 0 : 1
      }
      const jpa = jpColonArcRank(a)
      const jpb = jpColonArcRank(b)
      if (jpa !== jpb) return jpa - jpb
      // Demote short franchise+season stems when a longer arc-specific bare exists
      // ("dr stone 4th Season" loses to "dr stone science future").
      const franchisePenalty = (q) => {
        const body = foldAlnum(stripSeasonWords(q).body || q)
        if (!body || seasonSearchFormRank(q) >= 4) return 0
        const qBody = String(stripSeasonWords(q).body || q).trim()
        const qToks = qBody.split(/\s+/).filter(Boolean)
        const longerArc = stemPool.some((other) => {
          if (seasonSearchFormRank(other) < 4) return false
          const oraw = String(stripSeasonWords(other).body || other).trim()
          // Long English + trailing season digit ("… compulsive gambler 2") is not a
          // season-isolating arc — franchise "kakegurui 2nd Season" must stay preferred.
          if (/^.+\s+[2-9]\d?$/.test(oraw) && foldAlnum(oraw).length >= 20) return false
          const ob = foldAlnum(oraw)
          if (ob.startsWith(body) && ob.length > body.length + 3) return true
          // Shared franchise head: JP-particle colon-arc bare beats English subtitle S{n}
          // ("kancolle itsuka ano umi de" > "kancolle let s meet at sea S2").
          const oToks = oraw.split(/\s+/).filter(Boolean)
          if (
            qToks.length >= 4 &&
            oToks.length >= 4 &&
            foldAlnum(qToks[0] || '') === foldAlnum(oToks[0] || '') &&
            foldAlnum(qToks[0] || '').length >= 6 &&
            /\b(?:no|de|wo|o|ga|ni|wa|to)\b/i.test(oraw) &&
            !/\b(?:no|de|wo|o|ga|ni|wa|to)\b/i.test(qBody)
          ) {
            return true
          }
          return false
        })
        return longerArc ? 1 : 0
      }
      const fa = franchisePenalty(a)
      const fb = franchisePenalty(b)
      if (fa !== fb) return fa - fb
      // Prefer bare arc bodies over forced S{n}/II of the same body
      // (Higurashi … Sotsu bare beats … Sotsu S2 when English carries - SOTSU).
      // Part/Cour stems share the franchise body after strip — ignore them here.
      const seasonTwinPenalty = (q) => {
        if (seasonSearchFormRank(q) >= 4) return 0
        if (/\b(?:part|cour)\s*\d+\b/i.test(q)) return 0
        const body = foldAlnum(stripSeasonWords(q).body || q)
        if (!body) return 0
        const hasBareTwin = stemPool.some((other) => {
          if (seasonSearchFormRank(other) < 4) return false
          if (/\b(?:part|cour)\s*\d+\b/i.test(other)) return false
          return foldAlnum(stripSeasonWords(other).body || other) === body
        })
        return hasBareTwin ? 1 : 0
      }
      const sta = seasonTwinPenalty(a)
      const stb = seasonTwinPenalty(b)
      if (sta !== stb) return sta - stb
      // Space-split English brands ("over lord" / "over lord 2") lose to glued
      // scene forms ("overlord S2") — Nyaa indexes Overlord, not Over Lord.
      const spaceSplitBrandPenalty = (q) => {
        const body = String(stripSeasonWords(q).body || q).trim()
        const trail = String(q || '').trim().match(/^(.+?)\s+([2-9])$/i)
        const head = trail ? trail[1].trim() : body
        const parts = head.split(/\s+/).filter(Boolean)
        if (parts.length !== 2) return 0
        if (parts.some((t) => t.length < 4)) return 0
        if (/-/.test(head)) return 0
        const glued = foldAlnum(parts.join(''))
        if (glued.length < 6) return 0
        const hasGlued = stemPool.some((other) => {
          const ob = String(stripSeasonWords(other).body || other).trim()
          if (foldAlnum(ob) !== glued) return false
          return ob.split(/\s+/).filter(Boolean).length === 1
        })
        return hasGlued ? 1 : 0
      }
      const ssa = spaceSplitBrandPenalty(a)
      const ssb = spaceSplitBrandPenalty(b)
      if (ssa !== ssb) return ssa - ssb
      // Prefer Hepburn long-o "…daimaou" over AL "…daimao" / spaced "dai mao"
      // when both bodies exist (foldAlnum differs only by trailing u).
      const hepburnOuPenalty = (q) => {
        const k = foldAlnum(stripSeasonWords(q).body || q)
        if (!k || k.length < 8 || !k.endsWith('o') || k.endsWith('ou')) return 0
        return stemPool.some(
          (other) => foldAlnum(stripSeasonWords(other).body || other) === `${k}u`
        )
          ? 1
          : 0
      }
      const hoa = hepburnOuPenalty(a)
      const hob = hepburnOuPenalty(b)
      if (hoa !== hob) return hoa - hob
      // Long colon-English + trail digit ("… compulsive gambler 2") loses to franchise
      // season forms ("kakegurui 2nd Season") that Erai actually indexes.
      const longTrailDigitPenalty = (q) => {
        if (seasonSearchFormRank(q) < 4) return 0
        const trail = String(stripSeasonWords(q).body || q).match(/^(.+?)\s+(\d{1,2})$/)
        if (!trail) return 0
        const body = foldAlnum(trail[1])
        if (body.length < 16) return 0
        const sn = Number(trail[2])
        if (!Number.isFinite(sn) || sn < 2) return 0
        return stemPool.some((other) => {
          if (seasonSearchFormRank(other) >= 4) return false
          const ob = foldAlnum(stripSeasonWords(other).body || other)
          return ob.length >= 6 && ob.length <= 14 && body.startsWith(ob)
        })
          ? 1
          : 0
      }
      const lta = longTrailDigitPenalty(a)
      const ltb = longTrailDigitPenalty(b)
      if (lta !== ltb) return lta - ltb
      // Prefer short remake/arc qualifiers over truncated franchise heads
      // ("fullmetal alchemist brotherhood" > "fullmetal alchemist").
      // Do not demote compact heads for long English dumps ("jobless reincarnation").
      const extensionPenalty = (q) => {
        const rawBody = String(stripSeasonWords(q).body || q).trim()
        const body = foldAlnum(rawBody)
        const toks = rawBody.split(/\s+/).filter(Boolean)
        if (!body || body.length < 8 || toks.length < 2) return 0
        const hasQualifierExt = stemPool.some((other) => {
          if (other === q) return false
          const oraw = String(stripSeasonWords(other).body || other).trim()
          const ob = foldAlnum(oraw)
          const ot = oraw.split(/\s+/).filter(Boolean)
          if (!(ob.startsWith(body) && ob.length >= body.length + 6)) return false
          const extra = ot.slice(toks.length)
          return extra.length === 1 && foldAlnum(extra[0]).length >= 8
        })
        return hasQualifierExt ? 1 : 0
      }
      const ea = extensionPenalty(a)
      const eb = extensionPenalty(b)
      if (ea !== eb) return ea - eb
      // Prefer non-year twin when a Part/Cour-split sibling exists for the same body
      // ("new world" > "new world 2023"). Keep year remakes (Sorairo Utility 2025).
      const yearTwinPenalty = (q) => {
        if (!hasYearSearchTag(q) || isWeakYearStem(q)) return 0
        const partSplitNearby = searchList.some((t) => (partSplitNumber(t) || 0) > 1)
        if (!partSplitNearby) return 0
        const bare = foldAlnum(stripYearSearchTag(stripSeasonWords(q).body || q))
        if (!bare) return 0
        const hasTwin = stemPool.some((other) => {
          if (other === q || hasYearSearchTag(other)) return false
          return foldAlnum(stripSeasonWords(other).body || other) === bare
        })
        return hasTwin ? 1 : 0
      }
      const yta = yearTwinPenalty(a)
      const ytb = yearTwinPenalty(b)
      if (yta !== ytb) return yta - ytb
      const ya = hasYearSearchTag(a) && !isWeakYearStem(a) ? 0 : 1
      const yb = hasYearSearchTag(b) && !isWeakYearStem(b) ? 0 : 1
      if (ya !== yb) return ya - yb
      const sa = seasonSearchFormRank(a)
      const sb = seasonSearchFormRank(b)
      if (sa !== sb) return sa - sb
      // Among season-tagged stems, prefer shorter franchise bodies over English arc
      // extensions ("tower of god S2" > "tower of god workshop battle S2").
      // Require ≥3 tokens so "girlfriend" does not beat "girlfriend girlfriend".
      if (sa < 4 && sb < 4) {
        const bodyA = stripSeasonWords(a).body || a
        const bodyB = stripSeasonWords(b).body || b
        const ba = foldAlnum(bodyA)
        const bb = foldAlnum(bodyB)
        const ta = String(bodyA).trim().split(/\s+/).filter(Boolean).length
        const tb = String(bodyB).trim().split(/\s+/).filter(Boolean).length
        // Prefer short franchise S{n} over long English-subtitle S{n}
        // ("kakegurui S2" > "kakegurui compulsive gambler S2").
        if (
          ta <= 2 &&
          tb >= 3 &&
          ba.length >= 6 &&
          bb.startsWith(ba) &&
          bb.length > ba.length + 6
        ) {
          return -1
        }
        if (
          tb <= 2 &&
          ta >= 3 &&
          bb.length >= 6 &&
          ba.startsWith(bb) &&
          ba.length > bb.length + 6
        ) {
          return 1
        }
        // Single-token heads that are prefixes of multi-token titles are too generic
        // ("girlfriend S2" vs "girlfriend girlfriend S2" / "kanojo mo kanojo S2").
        if (ta === 1 && tb >= 2 && bb.startsWith(ba) && bb.length > ba.length + 3) return 1
        if (tb === 1 && ta >= 2 && ba.startsWith(bb) && ba.length > bb.length + 3) return -1
        if (
          ba &&
          bb &&
          (ba.startsWith(bb) || bb.startsWith(ba)) &&
          ba.length !== bb.length &&
          Math.min(ta, tb) >= 3 &&
          Math.min(ba.length, bb.length) >= 10
        ) {
          return ba.length - bb.length
        }
      }
      const oa = searchStemOrigin(a, searchList)
      const ob = searchStemOrigin(b, searchList)
      if (oa !== ob) return oa - ob
      const [ba, ya2, la] = searchStemRank(a)
      const [bb, yb2, lb] = searchStemRank(b)
      return ba - bb || ya2 - yb2 || la - lb || a.length - b.length || a.localeCompare(b)
    })
  // Drop meta nicknames entirely when a real stem exists (still kept in match titles).
  const nonMeta = searchQueries.filter((q) => !isMetaSearchStem(q))
  if (nonMeta.length) searchQueries = nonMeta
  // Drop movie/special subtitle extensions when a clean stem exists.
  const nonJunk = searchQueries.filter((q) => !isSubtitleJunkStem(q))
  if (nonJunk.length) searchQueries = nonJunk
  // Romance locale stems stay demoted via sort — do not hard-drop them here:
  // searchBases needs "uzumaki spirala" / "pasozyt" as signal to promote bare titles,
  // then strips them from Nyaa bases via ROMANCE_GLOSS_RE.
  // Drop truncated arc fragments when a clean stem exists ("return of the" vs "tower of god").
  const nonTrunc = searchQueries.filter((q) => !isTruncatedArcStem(q))
  if (nonTrunc.length) searchQueries = nonTrunc
  const nonDesc = searchQueries.filter((q) => !isDescriptiveExtensionStem(q, searchQueries))
  if (nonDesc.length) searchQueries = nonDesc
  // Drop compound-suffix franchise crumbs ("monogatari") when the full compound exists.
  const nonSuffix = searchQueries.filter((q) => !isCompoundSuffixStem(q, searchQueries))
  if (nonSuffix.length) searchQueries = nonSuffix
  // Drop weak year crumbs when a real stem exists ("alchemist 2009" vs Brotherhood).
  const nonWeakYear = searchQueries.filter((q) => !isWeakYearStem(q))
  if (nonWeakYear.length) searchQueries = nonWeakYear
  // Translation glosses ("beastars o lobo bom") stay demoted via sort — do not hard-drop
  // them here: searchBases needs them as signal to promote the bare short title.
  // Cryptic nicks (kanokari / nigoriri) stay demoted via sort above — do not hard-drop
  // them here: distinctive short tails like "yumemita" share the same length band.
  // When the primary readable stem is a long romaji dump (≥5 tokens), or short
  // English (3–4) beside a long romaji, promote one scene nick (≥6 alnum) into
  // slot 2 so Erai/SubsPlease "madome" / "eiyuuou" queries run.
  // Mid JP phrase primary (2 toks) that is a tail of a long dump → same (oreshura).
  searchQueries = searchQueries.slice(0, maxQueries)
  const primaryToks = String(stripSeasonWords(searchQueries[0] || '').body || searchQueries[0] || '')
    .trim().split(/\s+/).filter(Boolean).length
  const primaryKey = foldAlnum(stripSeasonWords(searchQueries[0] || '').body || searchQueries[0] || '')
  const hasLongRomaji = orderedQueries.some((q) => {
    const toks = String(stripSeasonWords(q).body || q).trim().split(/\s+/).filter(Boolean)
    return toks.length >= 6 && !isCrypticSearchNick(q)
  })
  const primaryInLongDump =
    primaryKey.length >= 8 &&
    orderedQueries.some((q) => {
      const toks = String(stripSeasonWords(q).body || q).trim().split(/\s+/).filter(Boolean)
      if (toks.length < 6 || isCrypticSearchNick(q)) return false
      const k = foldAlnum(q)
      return k.includes(primaryKey) && k.length > primaryKey.length + 8
    })
  if (
    primaryToks >= 5 ||
    (searchQueries[1] && String(stripSeasonWords(searchQueries[1]).body || '').split(/\s+/).filter(Boolean).length >= 5) ||
    (primaryToks >= 3 && primaryToks <= 4 && hasLongRomaji) ||
    (primaryToks === 2 && hasLongRomaji && primaryInLongDump)
  ) {
    const nick = orderedQueries.find((q) => {
      const body = stripSeasonWords(q).body || q
      const toks = String(body).trim().split(/\s+/).filter(Boolean)
      const n = foldAlnum(body).length
      return toks.length === 1 && n >= 6 && n < 14
    })
    if (nick && !searchQueries.some((q) => foldAlnum(q) === foldAlnum(nick))) {
      searchQueries = [searchQueries[0], nick, ...searchQueries.slice(1)].filter(Boolean)
      // de-dupe preserving order
      const seen = new Set()
      searchQueries = searchQueries.filter((q) => {
        const k = foldAlnum(q)
        if (seen.has(k)) return false
        seen.add(k)
        return true
      }).slice(0, maxQueries)
    }
  }

  if (!searchQueries.length) {
    searchQueries = searchList
      .slice(0, 2)
      .map((t) => {
        const folded = foldParticles(t)
        if (seasonKnown && folded.length >= 6) return `${folded} S${seasonHint}`
        return folded
      })
      .filter((q) => q.length >= 5)
  }

  // Drop compound-suffix crumbs from match titles (Ore Monogatari ⊈ via "Monogatari").
  const titleList = [...titles]
  const matchClean = titleList.filter((t) => !isCompoundSuffixStem(t, titleList))

  return {
    titles: matchClean.length ? matchClean : titleList,
    searchQueries
  }
}

/**
 * Drop CJK / Hangul so mixed Nyaa titles like "漢字 / Romaji Title" still match.
 * @param {string} title
 * @returns {string}
 */
export function stripCjk (title) {
  return String(title || '')
    .replace(CJK_RE, ' ')
    .replace(/\s*[\/|｜]\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Remove fansub brackets, technical parentheticals, episode tokens, and extensions.
 * Keeps title-like parentheticals (e.g. "(Show 2nd Season)") for matching.
 * @param {string} title
 * @returns {string}
 */
export function stripReleaseNoise (title) {
  return String(title || '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\(([^)]*)\)/g, (_, inner) => {
      const s = String(inner || '').trim()
      if (!s) return ' '
      // Pure year / episode-in-parens / meta tags
      if (/^\d{4}$/.test(s)) return ' '
      if (/^\d{1,3}(?:v\d+)?$/i.test(s)) return ' '
      if (/^(?:weekly|batch|incomplete|end|final|ova|oad|specials?)$/i.test(s)) return ' '
      if (/\b(?:WEB|WEBRIP|WEB-?DL|BLURAY|BD(?:RIP)?|DUAL|MULTI|HEVC|AVC|AV1|AAC|FLAC|EAC3|OPUS|X264|X265|H\.?26[45]|10[\s-]?BIT|REMUX|HDR|NF|AMZN|DSNP|CR|HULU|WEEKLY|BATCH)\b/i.test(s)) {
        return ' '
      }
      // Title alias in parens — keep for "Show.S02E01.(Show 2nd Season)"
      if (/[A-Za-z]{3,}/.test(s) && (/\s/.test(s) || s.length >= 6)) return ` ${s} `
      return ' '
    })
    // Scene SxxExx / dotted SxxExx left in the stem after bracket strip
    .replace(/\bS\d{1,2}E\d{1,3}\b/gi, ' ')
    // Trailing fansub episode dashes: "Show - 01" / "Show - 13v2"
    .replace(/\s[-–]\s*\d{1,3}(?:v\d+)?\b/gi, ' ')
    // Unbracketed tech tokens (ToonsHub-style flat names)
    .replace(/\b(?:\d{3,4}p|WEB-?DL|WEBRIP|BLURAY|BD(?:RIP)?|HEVC|AVC|AV1|AAC(?:\d(?:\.\d)?)?|FLAC|EAC3|OPUS|X264|X265|H\.?26[45]|10[\s-]?BIT|DUAL(?:-AUDIO)?|MULTI(?:-?SUBS?)?|ENG(?:LISH)?(?:-SUB)?|NF|AMZN|DSNP|CR|HULU)\b/gi, ' ')
    .replace(/\.(?:mkv|mp4|avi|ts|m2ts|webm)$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Best latin-only form for matching (full strip, or longest latin segment).
 * @param {string} title
 * @returns {string}
 */
export function latinMatchForm (title) {
  const cleaned = stripReleaseNoise(String(title || '').trim())
  if (!cleaned) return ''
  if (isLatinSearchable(cleaned)) return cleaned
  const stripped = stripCjk(cleaned)
  if (isLatinSearchable(stripped)) return stripped
  // Split on common bilingual separators and pick the longest latin chunk
  const parts = cleaned.split(/\s*[\/|｜]\s*/)
  let best = ''
  for (const p of parts) {
    const s = stripCjk(p)
    if (isLatinSearchable(s) && s.length > best.length) best = s
  }
  return best
}

/**
 * Soften Hepburn drift (Toukyuujo ↔ Toukyuujyo) by dropping y before a vowel.
 * @param {string} title
 * @returns {string}
 */
export function foldRomanization (title) {
  return foldAlnum(title).replace(/y(?=[aeiou])/g, '')
}

/**
 * Tight compare for AL ↔ Nyaa titles. Avoids short-substring false positives.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function titlesLooselyMatch (a, b) {
  const la = latinMatchForm(a)
  const lb = latinMatchForm(b)
  if (!la || !lb) return false
  if (!isLatinSearchable(la) || !isLatinSearchable(lb)) return false

  // Season-normalized bodies: "Show S2" ↔ "Show 2nd Season" ↔ "Show Season 2"
  const sa = stripSeasonWords(la)
  const sb = stripSeasonWords(lb)
  const bodyA = foldAlnum(sa.body || la)
  const bodyB = foldAlnum(sb.body || lb)
  if (bodyA && bodyB && bodyA.length >= 5 && bodyA === bodyB) {
    if (sa.season && sb.season && sa.season !== sb.season) return false
    return true
  }

  const keysA = [
    foldAlnum(la),
    foldRomanization(la),
    foldParticles(la).replace(/\s+/g, ''),
    compactCompounds(la).replace(/\s+/g, '')
  ].filter((k) => k.length >= 5)

  const keysB = [
    foldAlnum(lb),
    foldRomanization(lb),
    foldParticles(lb).replace(/\s+/g, ''),
    compactCompounds(lb).replace(/\s+/g, '')
  ].filter((k) => k.length >= 5)

  for (const ka of keysA) {
    for (const kb of keysB) {
      if (ka === kb) return true

      // Short titles: equality only (prevents "One" ⊂ "One Piece", "Kai" ⊂ …)
      if (ka.length < 10 || kb.length < 10) continue

      if (ka.includes(kb) || kb.includes(ka)) {
        const shorter = Math.min(ka.length, kb.length)
        const longer = Math.max(ka.length, kb.length)
        const shortKey = ka.length <= kb.length ? ka : kb
        const longKey = ka.length > kb.length ? ka : kb
        // Prefix / suffix containment — common for "Dodge Danko" ⊂ full romaji line
        if (
          shorter >= 10 &&
          (ka.endsWith(kb) || kb.endsWith(ka) || ka.startsWith(kb) || kb.startsWith(ka))
        ) {
          // Reject short franchise crumbs inside other compounds / series lines:
          // "monogatari" ⊂ "oremonogatari" / "monogatariseries…" (Bakemonogatari false hits).
          // Still allow longer distinctive nicks embedded in long release lines (rest ≥10).
          if (shorter < 14) {
            if (longKey.startsWith(shortKey) && longKey.length - shortKey.length >= 3) continue
            if (longKey.endsWith(shortKey)) {
              const rest = longKey.length - shortKey.length
              if (rest >= 3 && rest < 10) continue
            }
          }
          // Remake / arc qualifiers: "fullmetalalchemist" ⊈ "…brotherhood"
          // (2003 vs Brotherhood). Rest ≥8 keeps caramelise↔carameliser (rest 1).
          if (longKey.startsWith(shortKey) && longKey.length - shortKey.length >= 8) continue
          return true
        }
        // Long distinctive stems (14+) are safe even inside a longer release line
        // unless they are a remake-qualifier prefix (handled above via startsWith).
        if (shorter >= 14) {
          if (longKey.startsWith(shortKey) && longKey.length - shortKey.length >= 8) continue
          return true
        }
        // Require substantial overlap; reject tiny stems inside long titles
        if (shorter >= 12 && shorter / longer >= 0.6) return true
        if (shorter >= 16 && shorter / longer >= 0.5) return true
      }
    }
  }
  return false
}

/**
 * Season declared on a release line (S02E01 / S2 / 2nd Season), before noise strip.
 * @param {string} title
 * @returns {number | null}
 */
export function releaseSeasonFromTitle (title) {
  const raw = String(title || '')
  const sxe = raw.match(/(?:^|[^A-Za-z0-9])S(\d{1,2})E\d{1,3}(?![0-9])/i)
  if (sxe) {
    const n = Number(sxe[1])
    if (Number.isFinite(n) && n > 0) return n
  }
  // "Part N" is cour/arc subdivision (Science Future Part 3), not AL season —
  // strip before word-season parse so S4 targets still match Part-tagged Erai.
  const withoutPart = raw.replace(/\bpart\s*\d+\b/gi, ' ')
  const fromWords = stripSeasonWords(withoutPart).season
  return Number.isFinite(fromWords) && fromWords > 0 ? fromWords : null
}

/**
 * @param {string} releaseTitle
 * @param {string[]} targetTitles
 * @param {{ seasonHint?: number, partHint?: number }} [opts]
 * @returns {boolean}
 */
export function releaseMatchesTargetTitles (releaseTitle, targetTitles, opts = {}) {
  if (!releaseTitle || !targetTitles?.length) return false
  const wantSeason = Number(opts.seasonHint)
  const wantPart = Number(opts.partHint)
  const releaseSeason = releaseSeasonFromTitle(releaseTitle)
  const releasePart = partSplitNumber(releaseTitle)
  // Compare against parsed anime title when possible — caller may pass full Nyaa line;
  // fold still works on full lines but prefer matching the anime stem portion.
  return targetTitles.some((t) => {
    if (!titlesLooselyMatch(releaseTitle, t)) return false
    // When the caller declares a target season, reject other declared seasons
    // (S1 target must not accept "Dr. Stone S4"; S2 target must not accept S1).
    if (
      Number.isFinite(wantSeason) &&
      wantSeason > 0 &&
      Number.isFinite(releaseSeason) &&
      releaseSeason > 0 &&
      releaseSeason !== wantSeason
    ) {
      return false
    }
    // Cour 2+ targets: reject other Part/Cour tags (Part 1 batch ≠ Part 2).
    if (
      Number.isFinite(wantPart) &&
      wantPart > 1 &&
      Number.isFinite(releasePart) &&
      releasePart > 0 &&
      releasePart !== wantPart
    ) {
      return false
    }
    // Bare arc without Part/Cour/S{n} is prior cour (Erai "New World - 01" ≠ Part 2).
    // Season-tagged continuous (S3 - 12) stays allowed; resolve filters restart eps.
    if (Number.isFinite(wantPart) && wantPart > 1 && !(Number.isFinite(releasePart) && releasePart > 0)) {
      const hasSeasonTag =
        (Number.isFinite(releaseSeason) && releaseSeason > 0) ||
        /\bS\d{1,2}\b/i.test(releaseTitle)
      if (!hasSeasonTag) return false
    }
    return true
  })
}
