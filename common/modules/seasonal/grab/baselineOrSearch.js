/**
 * What is left of the app's Nyaa query building (the query ladder went with the app's own search, owner 2026-11-02): the
 * extras-parent rules the resolver reads (`extrasParentTitles`, `extrasKindFromTitles`, `releaseMatchesExtras*`,
 * `targetCanUseExtrasParent`), and the title hygiene the benchmark harness still imports (`createBaselineTitles`,
 * `pickTitlesForOr`). Ranking/filtering of results stays outside this module (acceptCandidate).
 */
import {
  isLatinSearchable,
  isUltraShortBrand,
  isShortBrandTitle,
  stripCjkParentheticals,
  isMetaSearchStem,
  isRomanceLocaleStem,
  isTranslationExtensionStem,
  isSubtitleJunkStem,
  isCrypticSearchNick,
  isCompoundSuffixStem,
  foldAlnum,
  stripSeasonWords,
  partSplitNumber,
  isNonSearchableLocaleTitle,
  latinMatchForm,
  releaseMatchesTargetTitles,
  hasYearSearchTag,
  stripYearSearchTag
} from './titleNormalize.js'

/**
 * Titles too generic to isolate a show on their own. Purely structural: a single
 * very short token, or a two-token phrase whose head is a stub. No name lists —
 * a title that is genuinely a common word is demoted, never dropped, so it still
 * reaches Nyaa when nothing more specific exists.
 * @param {string} q
 */
function isFloodProneOrTitle (q) {
  const body = String(stripSeasonWords(String(q || '').trim()).body || q || '').trim()
  const toks = body.split(/\s+/).filter(Boolean)
  const k = foldAlnum(body)
  // Ultra-short OR terms (K/X/F) flood Nyaa; 3–8 letter scene brands (mono) do not.
  if (toks.length === 1) return isUltraShortBrand(body) || k.length <= 2
  // Brand + format (`X OVA`, `Ai OVA`) still floods under the letter alone.
  if (
    toks.length === 2 &&
    isUltraShortBrand(toks[0]) &&
    /^(?:ova|oad|movie|film|special|ona)$/i.test(toks[1])
  ) {
    return true
  }
  if (toks.length !== 2) return false
  if (k.length < 6 || k.length > 12) return false
  return toks[0].replace(/\./g, '').length <= 3
}

/**
 * Single-token / brand+format titles that need a premiere year to survive Nyaa's
 * 75-row cap (`Memory`, `Ai`, `X OVA`). Year is additive — bare forms still match.
 * @param {string} q
 */
function needsYearDisambiguation (q) {
  if (hasYearSearchTag(q)) return false
  const body = String(stripSeasonWords(String(q || '').trim()).body || q || '').trim()
  const toks = body.split(/\s+/).filter(Boolean)
  const k = foldAlnum(body)
  if (!toks.length || !k) return false
  if (toks.length === 1 && k.length >= 2 && k.length <= 8) return true
  if (
    toks.length === 2 &&
    isUltraShortBrand(toks[0]) &&
    /^(?:ova|oad|movie|film|special|ona)$/i.test(toks[1])
  ) {
    return true
  }
  return false
}

/**
 * The token sequence Nyaa would index for a title. Only whitespace separates tokens —
 * `Ex-Arm` and `Kokkuri-san` index as one token each, so the phrase `"ex arm"` does not
 * match `Ex-Arm` at all. Two spellings that differ anywhere but in whitespace are
 * therefore different phrases and both have to survive into the query.
 * @param {string} s
 */
function tokenSignature (s) {
  return String(s || '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .join(' ')
}

/**
 * Prefer readable spaced forms when collapsing fold-duplicates.
 * @param {string} a
 * @param {string} b
 */
function preferSpacedOrReadable (a, b) {
  const sa = /\s/.test(a)
  const sb = /\s/.test(b)
  if (sa !== sb) return sa ? a : b
  const ta = String(a).trim().split(/\s+/).filter(Boolean).length
  const tb = String(b).trim().split(/\s+/).filter(Boolean).length
  // Prefer 2–4 token Hepburn ("Sora no Woto") over mora spam ("So Ra No Wo To").
  const band = (n) => (n >= 2 && n <= 4 ? 0 : n === 1 ? 1 : 2)
  if (band(ta) !== band(tb)) return band(ta) < band(tb) ? a : b
  return a.length <= b.length ? a : b
}

/**
 * Demote locale glosses / flood stems when building the OR title list.
 * @param {string} t
 * @param {string[]} pool
 * @param {number} index
 */
function orTitleNoiseScore (t, pool, index) {
  let score = index
  if (isRomanceLocaleStem(t)) score += 1000
  if (isTranslationExtensionStem(t, pool)) score += 800
  if (isSubtitleJunkStem(t)) score += 700
  if (isFloodProneOrTitle(t)) score += 500
  // Bare short stem when a year-anchored twin is in the pool — prefer the year form.
  if (
    needsYearDisambiguation(t) &&
    pool.some((o) => o !== t && hasYearSearchTag(o) && foldAlnum(stripYearSearchTag(o)) === foldAlnum(t))
  ) {
    score += 450
  }
  // French/Spanish/German article glosses when a romaji/english alternative exists
  if (
    /\b(?:le|la|les|des|du|un|une|el|los|las|der|die|das|von|het)\b/i.test(t) &&
    /[àâäéèêëïîôùûüçñœáíóú]/i.test(t) &&
    pool.some((o) => o !== t && !/[àâäéèêëïîôùûüçñœáíóú]/i.test(o) && foldAlnum(o).length >= 8)
  ) {
    score += 900
  }
  // Cryptic ani.zip nicks (bokurema) lose to full titles
  if (isCrypticSearchNick(t) && pool.some((o) => o !== t && !isCrypticSearchNick(o) && foldAlnum(o).length > foldAlnum(t).length + 3)) {
    score += 400
  }
  // English idiom glosses with no shared stem vs a distinctive pooled title
  // ("Once Upon A Time" flooding Windaria). Demote hard so romaji wins the OR slot.
  {
    const toks = String(t || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
    const functionish = toks.filter((w) =>
      /^(?:once|upon|a|an|the|of|and|or|in|to|for|with|from|time|tale|story|legends?)$/i.test(w)
    )
    if (
      toks.length >= 3 &&
      functionish.length >= 2 &&
      pool.some((o) => {
        if (o === t) return false
        const ot = String(o || '')
          .trim()
          .split(/\s+/)
          .filter(Boolean)
        if (ot.length !== 1 || foldAlnum(o).length < 6) return false
        const a = foldAlnum(t)
        const b = foldAlnum(o)
        return !a.includes(b) && !b.includes(a.slice(0, Math.min(6, a.length)))
      })
    ) {
      score += 950
    }
  }
  // Franchise-head floods: a one-token stem that a longer pooled title contains.
  if (isCompoundSuffixStem(t, pool)) score += 900
  // English 2-token gloss ("Monster Tale") when a long JP compound exists
  {
    const toks = String(t || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
    if (
      toks.length === 2 &&
      /^(?:tale|story|chronicle|histoires?)$/i.test(toks[1]) &&
      pool.some((o) => {
        if (o === t) return false
        const ot = String(o || '')
          .trim()
          .split(/\s+/)
          .filter(Boolean)
        return ot.length === 1 && foldAlnum(o).length >= 12
      })
    ) {
      score += 700
    }
  }
  // Colon subtitles ("mono: Weekend Animation") rarely index; prefer bare "Mono"
  if (
    /:/.test(t) &&
    pool.some((o) => o !== t && !/:/.test(o) && foldAlnum(o).length >= 3 && foldAlnum(o).length <= 12)
  ) {
    score += 350
  }
  // Fully glued dumps lose to spaced fold-twins (shominsample ⊂ Shomin Sample)
  if (
    !/\s/.test(t) &&
    pool.some((o) => o !== t && /\s/.test(o) && foldAlnum(o) === foldAlnum(t))
  ) {
    score += 450
  }
  const toks = String(t || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (toks.length === 1) score += 120
  if (toks.length > 8) score += 80
  return score
}

/**
 * Port of upstream Shiru createTitles (extensions/handler.js) with light cleanup
 * that does not invent ranking rules.
 * @param {string[]} rawTitles
 * @returns {string[]}
 */
export function createBaselineTitles (rawTitles) {
  const grouped = [
    ...new Set(
      (rawTitles || [])
        .map((t) => String(t || '').trim())
        .map((t) => {
          const stripped = stripCjkParentheticals(t)
          return stripped || t
        })
        // Translations never reach a query. The match set keeps them (see
        // `collectTitleSources`) — this is the query funnel, and a Spanish or Polish
        // spelling cannot appear in the English-translated category being searched, so
        // every slot it takes is one a real spelling does not get.
        .filter((name) => !isNonSearchableLocaleTitle(name))
        .filter((name) => isShortBrandTitle(name) || (name.length > 3 && isLatinSearchable(name)))
    )
  ]
  /** @type {string[]} */
  const titles = []
  /**
   * Upstream stems sometimes already carry a season marker, and rewriting one onto
   * another produces phrases no release ever uses ("… season S2"). Those cost query
   * length and match nothing.
   * @param {string} title
   */
  const seasonMarkerCount = (title) =>
    (String(title).match(
      // Composite forms first so "3rd Season" counts once, not twice.
      /\b\d(?:st|nd|rd|th)\s+seasons?\b|\bseasons?\s*\d+\b|\bS\d{1,2}\b|\bseasons?\b/gi
    ) || []).length

  /** @param {string} title */
  const appendTitle = (title) => {
    if (seasonMarkerCount(title) > 1) return
    titles.push(title)
    // `\d(?!\w)` so "Season 2nd Season" is not read as "Season 2" → "S2nd Season".
    const ordinal = title.match(/\b(\d)(?:st|nd|rd|th) Season\b/i)
    const numbered = title.match(/\bSeason (\d)(?!\w)/i)
    const rewritten = numbered
      ? title.replace(/\bSeason \d(?!\w)/i, `S${numbered[1]}`)
      : ordinal
        ? title.replace(/\b\d(?:st|nd|rd|th) Season\b/i, `S${ordinal[1]}`)
        : ''
    if (rewritten && seasonMarkerCount(rewritten) <= 1) titles.push(rewritten)
  }
  for (const title of grouped) {
    const base = String(title)
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      // Curly / backtick / acute apostrophes are the same character to a release namer.
      // Left alone they triple every possessive title ("Hell's Paradise") into near
      // duplicate phrases that crowd the real alternates out of the query budget.
      .replace(/[\u2018\u2019\u02BC\u00B4`]/g, "'")
      .replace(/\(\s*(?:TV|OVA|ONA)\s*\)/gi, ' ')
      .replace(/#\W*[0-9A-Fa-f]{3,8}\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    // Nyaa matches every phrase term but the last one exactly, so `Gugure!` and
    // `Gugure` are different terms and the stripped spelling cannot stand in for the
    // punctuated one. Keep both rather than picking a winner.
    const cleaned = base.replace(/[!?]+/g, ' ').replace(/\s+/g, ' ').trim()
    if (!cleaned) continue
    if (isShortBrandTitle(cleaned)) {
      appendTitle(cleaned)
      continue
    }
    if (cleaned.length <= 3) continue
    if (isMetaSearchStem(cleaned)) continue
    // Releases also swap the separator inside a title freely (`Ranma 1/2` ships as
    // `Ranma 1-2`, `Ex-Arm` as `Ex Arm`). Each spelling is a distinct phrase in the
    // index, so emit them all and let query length decide how many survive.
    const swapSlash = (s) => s.replace(/(?<=[A-Za-z0-9])[/](?=[A-Za-z0-9])/g, '-')
    // A standalone " - " is its own token, so it breaks phrase adjacency: releases
    // titled "Magi - The Labyrinth of Magic" are not matched by the colon spelling's
    // phrase at all. Emit the dashed form of any "Title: Subtitle" too.
    const swapColon = (s) => s.replace(/(?<=[A-Za-z0-9])\s*:\s+(?=[A-Za-z0-9])/g, ' - ')
    // A colon with *no* space after it is a different case, and the dashed form above
    // never reaches it. Nyaa keeps an intra-word hyphen inside the token — verified
    // live: `"Tamashii-hen"` matches, `"Tamashii hen"` and `"Tamashiihen"` both return
    // nothing — so `Re-Stage!` is unreachable from `Re:Stage!` by any spacing. The
    // substitution is the one release namers make anyway, because `:` is illegal in a
    // filename.
    const swapTightColon = (s) => s.replace(/(?<=[A-Za-z0-9]):(?=[A-Za-z0-9])/g, '-')
    // A numbered installment is written `Name N: Subtitle` in metadata, but releases
    // put the number somewhere else entirely (`Towa no Quon 3: Mugen no Renza` ships
    // as `Towa No Quon - Movie 3`, or as one `Towanoquon Movie 1-6` batch), so the
    // metadata spelling matches nothing while the bare franchise head matches 42 rows.
    // Only a standalone one/two-digit number goes — `Mob Psycho 100` and `Ranma 1/2`
    // keep theirs.
    // The number is also what proves the head is a franchise name rather than a stray
    // generic phrase, so the head alone is safe to emit here in a way that stripping a
    // subtitle off an unnumbered title would not be.
    //
    // End-of-string `$` used to fire for bare `Macross 7` / `Wild 7` / `009-1`-style
    // title-identity numbers (the digit IS the name). Those flooded every Macross row
    // under the head alone and audited as query_flood. Only emit the head when a real
    // subtitle follows the number.
    const installmentHead = (s) => {
      const m = String(s).match(/^(.*[A-Za-z])\s+\d{1,2}(?:\s*[:~]\s+|\s+[-–—]\s+)/)
      if (!m) return ''
      const head = m[1].trim()
      // "Wild 7: Biker Knights" must not emit bare "Wild" (fills the feed with
      // "A Wild Last Boss…" noise). Franchise heads need ≥2 tokens
      // ("Towa no Quon 3: …", "Break Blade 5: …").
      if (head.split(/\s+/).filter(Boolean).length < 2) return ''
      return head
    }
    // Release namers shorten a long official title to its first two segments:
    // `NARUTO: Soyokazeden - Naruto to Mashin to Mitsu no Onegai Dattebayo!!` ships as
    // `Naruto Soyokazeden Movie: …`. Phrases match by adjacency, so the full spelling
    // hits nothing at all and the two-segment prefix is the longest form that can.
    const twoSegmentHead = (s) => {
      const parts = String(s).split(/\s*[:~]\s+|\s+[-–—]\s+/).map((p) => p.trim()).filter(Boolean)
      return parts.length >= 3 ? parts.slice(0, 2).join(' ') : ''
    }
    const variants = new Set([
      base,
      cleaned,
      swapSlash(base),
      swapSlash(cleaned),
      swapColon(base),
      swapColon(cleaned),
      swapTightColon(base),
      swapTightColon(cleaned),
      installmentHead(cleaned),
      twoSegmentHead(base),
      twoSegmentHead(cleaned),
      cleaned.replaceAll('-', ' '),
      cleaned.replaceAll("'", ''),
      cleaned.replaceAll('"', ''),
      cleaned.replaceAll('-', ' ').replaceAll("'", '').replaceAll('"', '')
    ])
    for (const v of variants) {
      const t = String(v).replace(/\s+/g, ' ').trim()
      if (t.length > 3 && !isMetaSearchStem(t)) appendTitle(t)
    }
  }
  const seen = new Set()
  /** @type {string[]} */
  const out = []
  const byFold = new Map()
  for (const t of titles) {
    // Dedupe on the token sequence Nyaa would index, not on the flattened fold:
    // "Dan Da Dan" and "Dandadan" are different phrases in the index, and collapsing
    // them to one costs every release that uses the other spelling.
    const k = tokenSignature(t)
    if (!k) continue
    const prev = byFold.get(k)
    if (!prev) byFold.set(k, t)
    else byFold.set(k, preferSpacedOrReadable(t, prev))
  }
  for (const t of byFold.values()) {
    const lc = t.toLowerCase()
    if (seen.has(lc)) continue
    seen.add(lc)
    out.push(t)
  }
  return out
}

/** Does this title carry a season marker of any form (S2 / Season 2 / 2nd Season / II)? */
function hasSeasonMarker (title) {
  return !!stripSeasonWords(String(title || '')).season
}

/** Does this title carry a Part/Cour 2+ marker? */
function hasPartMarker (title) {
  const n = partSplitNumber(String(title || ''))
  return Number.isFinite(n) && n > 1
}

/**
 * For a sequel target, a phrase that names only the franchise matches every season.
 * Nyaa caps a feed at 75 newest rows, so on a franchise with a newer season airing
 * that one phrase can fill the entire response and bury the season being searched.
 * Drop those heads when a season-marked spelling of the same title already exists —
 * a genuinely different alternate title, marked or not, is untouched.
 * @param {string} title
 * @param {string[]} pool
 */
function isUnmarkedSequelHead (title, pool) {
  if (hasSeasonMarker(title)) return false
  const k = foldAlnum(title)
  if (!k) return false
  return pool.some((other) => {
    if (other === title || !hasSeasonMarker(other)) return false
    const ok = foldAlnum(other)
    return ok.length > k.length && ok.startsWith(k)
  })
}

/**
 * Cour/Part 2+ twin of `isUnmarkedSequelHead`: bare "5 oku nen button" / "oshiri tantei 7"
 * fill the feed with prior-cour rows that the Part gate rejects. Drop them when a
 * Part/Cour-tagged spelling of the same body is already in the pool.
 * @param {string} title
 * @param {string[]} pool
 */
function isUnmarkedPartHead (title, pool) {
  if (hasPartMarker(title)) return false
  const k = foldAlnum(stripSeasonWords(title).body || title)
  if (!k) return false
  return pool.some((other) => {
    if (other === title || !hasPartMarker(other)) return false
    const otherBody = foldAlnum(stripSeasonWords(other).body || other)
    return otherBody === k || (foldAlnum(other).startsWith(k) && foldAlnum(other).length > k.length)
  })
}

/**
 * A single word lifted out of the middle or end of a longer pooled title — "princess"
 * from "Fena: Pirate Princess". As a phrase it matches every unrelated show carrying
 * that word and can fill the whole 75-row feed, burying the real title.
 *
 * Position is what separates a fragment from a brand: a leading word is the show's own
 * name ("mono" in "mono: Weekend Animation", "Yuusha" in "Yuusha Yamemasu") and stays.
 * @param {string} title
 * @param {string[]} pool
 */
function isTitleWordFragment (title, pool) {
  const tokens = tokenSignature(title).split(' ').filter(Boolean)
  if (tokens.length !== 1) return false
  const word = tokens[0]
  // A whole `Franchise: Entry` segment is not a word carved out of a title, it *is* the
  // title — metadata writes franchise members that way ("Mazinger: Mazinkaiser") and the
  // entry's own name is the only spelling releases use. "princess" is still a fragment of
  // "Fena: Pirate Princess": one word of the segment, not the segment. Asked of the whole
  // pool, since the separator-folded spelling ("Mazinger Mazinkaiser") is in there too and
  // would go on vetoing on its own.
  const isFranchiseEntryName = pool.some((other) => {
    const segments = String(other).split(/\s*[:~]\s*|\s+[-–—]\s+/).map((p) => p.trim()).filter(Boolean)
    return segments.length > 1 && tokenSignature(segments[segments.length - 1]) === word
  })
  if (isFranchiseEntryName) return false
  return pool.some((other) => {
    if (other === title) return false
    let otherTokens = tokenSignature(other).split(' ').filter(Boolean)
    // A leading article does not carve a word out of anything: "The Slayers" is the
    // same name as "Slayers", so counting the article as a position made the synonym
    // disqualify the real title and the query went out without it entirely.
    if (otherTokens.length > 1 && /^(?:the|a|an)$/.test(otherTokens[0])) {
      otherTokens = otherTokens.slice(1)
    }
    return otherTokens.length > 1 && otherTokens.indexOf(word) > 0
  })
}

/**
 * Prefer high-signal titles for Nyaa OR (hygiene + length band).
 * @param {string[]} titles
 * @param {number} [max=10]
 * @param {{ seasonHint?: number, partHint?: number }} [opts]
 */
export function pickTitlesForOr (titles, max = 10, opts = {}) {
  const all = [...(titles || [])].filter(Boolean)
  const sequel = Number(opts.seasonHint) > 1
  const partSplit = Number(opts.partHint) > 1 || all.some((t) => hasPartMarker(t))
  let list = sequel ? all.filter((t) => !isUnmarkedSequelHead(t, all)) : all
  if (partSplit) list = list.filter((t) => !isUnmarkedPartHead(t, all))
  if (!list.length) return []

  const hasLongerAlt = (t) => {
    const k = foldAlnum(t)
    return list.some((o) => {
      if (o === t) return false
      if (isUltraShortBrand(o) || isSubtitleJunkStem(o) || isRomanceLocaleStem(o)) return false
      const ok = foldAlnum(o)
      if (isUltraShortBrand(t) || k.length <= 2) return ok.length >= 3
      if (k.length <= 3) return ok.length >= k.length + 4
      return false
    })
  }

  // Only one thing earns a hard drop: a phrase so generic it matches unrelated shows
  // and fills the 75-row feed. Everything else (locale glosses, translation variants,
  // spelling twins) is merely lower value - orTitleNoiseScore ranks those down, and
  // since a show averages 4 titles against a 14 budget they almost always fit anyway.
  const usable = list.filter((t) => {
    // Bare K/X/F/NO.6 when a real alt exists (X/1999, Number Six).
    if ((isUltraShortBrand(t) || foldAlnum(t).length <= 3) && hasLongerAlt(t)) return false
    // A single word carved out of a longer title: "monogatari" from "Bakemonogatari",
    // "princess" from "Fena: Pirate Princess". A leading word is the show's own brand
    // ("mono", "Yuusha") and survives.
    if (isCompoundSuffixStem(t, list)) {
      // Keep distinctive single-token brands that longer titles only qualify
      // ("Windaria" inside "Tales of Windaria" / "Legend of Fabulous…").
      const toks = String(t || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
      const k = foldAlnum(t)
      const qualifiedBrand = toks.length === 1 && k.length >= 6 && list.some((o) => {
        if (o === t) return false
        return (
          /^(?:tales|legend|story|chronicles?)\s+of\s+/i.test(String(o)) &&
          foldAlnum(o).endsWith(k)
        )
      })
      if (!qualifiedBrand) return false
    }
    if (isTitleWordFragment(t, list)) return false
    // English idiom gloss with zero shared stem vs a single-token romaji ("Once Upon A
    // Time" flooding Windaria). Hard-drop when a distinctive alt exists — demotion alone
    // still spends an OR slot and saturates the feed.
    {
      const toks = String(t || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
      const functionish = toks.filter((w) =>
        /^(?:once|upon|a|an|the|of|and|or|in|to|for|with|from|time|tale|story|legends?)$/i.test(w)
      )
      if (
        toks.length >= 3 &&
        functionish.length >= 2 &&
        list.some((o) => {
          if (o === t) return false
          const ot = String(o || '')
            .trim()
            .split(/\s+/)
            .filter(Boolean)
          if (ot.length !== 1 || foldAlnum(o).length < 6) return false
          const a = foldAlnum(t)
          const b = foldAlnum(o)
          return !a.includes(b) && !b.includes(a.slice(0, Math.min(6, a.length)))
        })
      ) {
        return false
      }
    }
    return true
  })
  const pool = usable.length ? usable : list

  // Penalty only — `orTitleNoiseScore` folds the pool index into its score, which makes
  // every title's score unique and leaves generation order deciding everything. Scoring
  // at index 0 isolates the demotions so titles of equal standing can be compared.
  const ranked = pool
    .map((t, i) => ({ t, i, noise: orTitleNoiseScore(t, pool, 0) }))
    .sort((a, b) => a.noise - b.noise || a.i - b.i)

  // Spend the budget on distinct *titles* before spellings of one title.
  //
  // A flat ranking gives near-identical variants near-identical scores, so a show with
  // one heavily-permuted name eats the whole budget with it: Mushoku Tensei II Part 2
  // generates 96 titles and the 14 picked were seven "Jobless Reincarnation" spellings
  // (Season 2 / S2 / (2024) / Cour 2) plus a Spanish one — the romaji Erai-raws actually
  // uses never made the cut. Grouping by the name underneath the season/part/year
  // markers and taking one per family per round fixes that without ranking changes.
  const familyKey = (t) => foldAlnum(
    String(t)
      .replace(/\b(?:season|part|cour)\s*\d{1,2}\b/gi, ' ')
      .replace(/\b\d(?:st|nd|rd|th)\s+seasons?\b/gi, ' ')
      .replace(/\bS\d{1,2}\b/g, ' ')
      .replace(/\(?\b(?:19|20)\d{2}\b\)?/g, ' ')
  )
  // Two kinds of penalty live in that score and they must not be treated alike. The
  // explicit demotions (locale gloss, flood-prone, glued dump — 350 and up) mean "this
  // title is worse". The incidental ones (+120 single token, +80 over eight tokens) mean
  // "slightly awkward shape" — and an 80 for one extra word was enough to bury the
  // romaji under ten permutations of the English name. Only real demotions outrank
  // covering another title; below that, family diversity wins.
  const DEMOTED = 300
  /** @type {Map<string, number>} */
  const familySeen = new Map()
  const spread = ranked.map((r) => {
    const key = familyKey(r.t) || r.t.toLowerCase()
    const repeat = familySeen.get(key) || 0
    familySeen.set(key, repeat + 1)
    return { ...r, repeat, tier: r.noise >= DEMOTED ? 1 : 0 }
  })
  spread.sort((a, b) =>
    a.tier - b.tier || a.repeat - b.repeat || a.noise - b.noise || a.i - b.i
  )

  const out = []
  const seen = new Set()
  for (const { t } of spread) {
    const k = t.toLowerCase()
    if (seen.has(k)) continue
    seen.add(k)
    out.push(t)
    if (out.length >= max) break
  }
  if (!out.length) {
    for (const t of list) {
      const k = t.toLowerCase()
      if (seen.has(k)) continue
      seen.add(k)
      out.push(t)
      if (out.length >= max) break
    }
  }
  return out
}

/** Trailing marker that makes an entry an extra of some parent series. */
const EXTRAS_SUFFIX_RE =
  /[\s:_-]+(?:OVAs?|OADs?|OAVs?|Specials?|SPs?|ONA|Picture Drama|Recap|Mini(?:\s+Anime)?|minis?|ミニ(?:アニメ)?)\s*$/iu
/**
 * Explicit title evidence that an untyped target is an extra of its parent series.
 *
 * `GrabTarget.format` is normally authoritative, but older/synthetic callers can omit it.
 * A trailing OVA/Special-style marker is enough fallback evidence; `Gaiden`, `Interlude`, and
 * `Kansoukyoku` are deliberately excluded because they also name ordinary TV spin-offs.
 */
const EXPLICIT_EXTRAS_TARGET_TAIL_RE = EXTRAS_SUFFIX_RE
/**
 * Mid-title specials: `Dr. STONE Special Episode – RYUSUI`. Trailing-only suffix
 * matching misses these, so extras-parent Nyaa queries never fire.
 */
const EXTRAS_INLINE_RE = /[\s:_-]+Special(?:\s+Episode)?(?:\s*[-–:].*)?$/i
/** Side-story / gaiden entries published under the parent franchise name. */
const EXTRAS_GAIDEN_RE = /\s*[:：]?\s*Gaiden(?:\s*[:：].*)?$/i
/** Interlude / Kansoukyoku mid-arc OVAs (`RahXephon Kansoukyoku: …`). */
const EXTRAS_INTERLUDE_RE =
  /\s*[:：]?\s*(?:Interlude|Kansoukyoku|間奏曲)(?:\s*[:：/\-].*)?$/iu

/**
 * Whether the target's own title explicitly identifies it as an extra when its AniList
 * format is unavailable.
 *
 * @param {string[]} titles
 * @returns {boolean}
 */
function targetExplicitlyNamesExtra (titles) {
  return (titles || []).some((title) => {
    const s = String(title || '').trim()
    return EXPLICIT_EXTRAS_TARGET_TAIL_RE.test(s) || EXTRAS_INLINE_RE.test(s)
  })
}

/**
 * Whether it is valid to search/match an entry under its parent series plus an extras marker.
 *
 * This must be shared by query construction and resolution: producing a parent-OVA query for
 * a TV Gaiden target spends one of Nyaa's capped result slots on candidates the resolver must
 * reject, while a missing format on a clearly named `… OVA` entry is still legitimate.
 *
 * @param {{ format?: string | null, titles?: string[] | null }} target
 * @returns {boolean}
 */
export function targetCanUseExtrasParent (target) {
  const format = String(target?.format || '').toUpperCase()
  if (['OVA', 'ONA', 'SPECIAL'].includes(format)) return true
  return !format && targetExplicitlyNamesExtra(target?.titles || [])
}

/**
 * Which kind of extra the AniList entry is, from its own title suffix.
 *
 * Databases split these cleanly — Mob Psycho mini (SPECIAL, 6×7min) is not the
 * REIGEN OVA (OVA, 1×60min) — but parent-pack search collapses both onto
 * "Mob Psycho + OVA|Special". The kind decides which pack marker is allowed.
 *
 * @param {string[]} titles
 * @returns {'mini' | 'ova' | 'oad' | 'ona' | 'special' | 'picture_drama' | 'recap' | null}
 */
export function extrasKindFromTitles (titles) {
  for (const title of titles || []) {
    const s = String(title || '')
    // `Mini Anime` is AniList's usual spelling; bare `mini` is the short scene form.
    // Match the longer form first so the suffix is not left as leftover "Anime".
    if (
      /[\s:_-]+mini(?:\s+anime)?\s*$/i.test(s) ||
      /ミニアニメ\s*$/u.test(s) ||
      /ミニ\s*$/u.test(s)
    ) {
      return 'mini'
    }
    if (/[\s:_-]+picture\s*dramas?\s*$/i.test(s)) return 'picture_drama'
    if (/[\s:_-]+recaps?\s*$/i.test(s)) return 'recap'
    if (/[\s:_-]+OADs?\s*$/i.test(s)) return 'oad'
    if (/[\s:_-]+ONAs?\s*$/i.test(s)) return 'ona'
    if (/[\s:_-]+OVAs?\s*$/i.test(s)) return 'ova'
    if (EXTRAS_GAIDEN_RE.test(s) || /\bGaiden\b/i.test(s)) return 'ova'
    if (EXTRAS_INTERLUDE_RE.test(s) || /\bInterlude\b/i.test(s) || /\bKansoukyoku\b/i.test(s)) {
      return 'ova'
    }
    if (/[\s:_-]+(?:Specials?|SPs?)\s*$/i.test(s)) return 'special'
    if (EXTRAS_INLINE_RE.test(s)) return 'special'
  }
  return null
}

/**
 * Whether a release line declares the extras kind the target needs.
 *
 * Mini shorts ship as "… mini" or inside "Specials" packs. A pack that only
 * advertises OVA is almost always a different work (REIGEN for Mob Psycho).
 *
 * @param {string} line
 * @param {'mini' | 'ova' | 'oad' | 'ona' | 'special' | 'picture_drama' | 'recap' | null} kind
 * @returns {boolean}
 */
export function releaseMatchesExtrasKind (line, kind) {
  const s = String(line || '')
  if (!kind) {
    return /\b(?:OVAs?|OADs?|ONAs?|Specials?|SPs?\b|S00E\d{1,3}|Extras?|minis?)\b/i.test(s)
  }
  if (kind === 'mini') {
    if (/\bminis?\b/i.test(s) || /ミニ/.test(s)) return true
    // BD "Specials" compilations hold the short mini episodes; bare OVA does not.
    if (/\bSpecials?\b/i.test(s)) return true
    return false
  }
  if (kind === 'ova' || kind === 'oad') {
    return /\b(?:OVAs?|OADs?|S00E\d{1,3})\b/i.test(s)
  }
  if (kind === 'ona') {
    return /\b(?:ONAs?|S00E\d{1,3}|Specials?|Extras?)\b/i.test(s)
  }
  if (kind === 'special') {
    // Series packs often label extras as "+ OVA" even when AniList calls the entry
    // Specials (Wandering Son Season 1 + OVA ↔ Hourou Musuko Specials).
    return /\b(?:Specials?|SPs?\b|S00E\d{1,3}|Extras?|minis?|OVAs?|OADs?|ONAs?)\b/i.test(s)
  }
  if (kind === 'picture_drama') {
    return /\bpicture\s*dramas?\b/i.test(s) || /\bSpecials?\b/i.test(s) || /\bS00E\d{1,3}\b/i.test(s)
  }
  if (kind === 'recap') {
    return /\brecaps?\b/i.test(s) || /\bSpecials?\b/i.test(s)
  }
  return false
}

/**
 * Parent-series pack title check for an extras target.
 *
 * Stripping "mini" / "OVA" from the AniList title often drops a franchise number the
 * release still carries (`Mob Psycho mini` → parent `Mob Psycho`, release
 * `Mob Psycho 100 Specials`). Exact fold equality then fails the short-title gate;
 * a prefix match recovers those packs without accepting unrelated shows.
 *
 * @param {string} line
 * @param {string[]} parents
 * @returns {boolean}
 */
export function releaseMatchesExtrasParent (line, parents) {
  if (releaseMatchesTargetTitles(line, parents, {})) return true
  const rf = foldAlnum(latinMatchForm(line) || line)
  if (!rf) return false
  for (const parent of parents || []) {
    const pf = foldAlnum(parent)
    // DearS (5) and similar short parents still head "DearS Anime Complete (Special…)".
    // Digit franchise heads (`2.43`) are shorter still but appear mid-line after the group.
    if (pf.length >= 5 && rf.startsWith(pf)) return true
    if (/^\d{2,4}$/.test(pf) && rf.includes(pf)) return true
  }
  return false
}

/**
 * The parent series name of an OVA / Special / ONA entry.
 *
 * AniList gives extras their own entry, but releases almost never do: the OVA ships
 * inside the season pack ("Net-juu no Susume S01 + OVA", "Laid-Back Camp [Season 1-3 +
 * Movie + Specials]") or under TVDB season-zero numbering ("… S00E01"). Searching the
 * extra's own title finds nothing — every one of these returns zero rows on its own
 * name. The parent's name plus an extras marker finds all of them.
 *
 * @param {string[]} titles
 * @returns {string[]}
 */
export function extrasParentTitles (titles) {
  /** @type {string[]} */
  const out = []
  const seen = new Set()
  for (const title of titles || []) {
    const s = String(title || '')
    let parent = ''
    if (EXTRAS_SUFFIX_RE.test(s)) {
      parent = s.replace(EXTRAS_SUFFIX_RE, '').trim()
    } else if (EXTRAS_INLINE_RE.test(s)) {
      parent = s.replace(EXTRAS_INLINE_RE, '').trim()
    } else if (EXTRAS_GAIDEN_RE.test(s) || /\bGaiden\b/i.test(s)) {
      parent = s.replace(EXTRAS_GAIDEN_RE, '').replace(/\s+Gaiden\b.*$/i, '').trim()
    } else if (EXTRAS_INTERLUDE_RE.test(s)) {
      parent = s.replace(EXTRAS_INTERLUDE_RE, '').trim()
    } else if (/\bInterlude\b/i.test(s)) {
      parent = s.replace(/\s*[:：]?\s*Interlude\b.*$/i, '').trim()
    } else if (/\bKansoukyoku\b/i.test(s)) {
      parent = s.replace(/\s*[:：]?\s*Kansoukyoku\b.*$/i, '').trim()
    } else {
      continue
    }
    const key = foldAlnum(parent)
    // Digit franchise heads (`2.43 Mini Anime`) fold to 3 chars; still distinctive.
    if (!key || seen.has(key)) continue
    if (key.length < 4 && !/^\d{2,4}$/.test(key)) continue
    seen.add(key)
    out.push(parent)
  }
  // Once any marker produced a parent, peel colon-heads from sibling titles too
  // (`Attack on Titan: No Regrets` beside `Shingeki no Kyojin Gaiden: …`).
  if (out.length) {
    for (const title of titles || []) {
      const s = String(title || '').trim()
      const m = s.match(/^([^:]{6,}?)\s*[:：]\s+\S/)
      if (!m) continue
      const parent = m[1].trim()
      // Skip heads that still look like the extra (`RahXephon Interlude`).
      if (EXTRAS_INTERLUDE_RE.test(parent) || /\b(?:Gaiden|Interlude|Kansoukyoku)\b/i.test(parent)) {
        continue
      }
      const key = foldAlnum(parent)
      if (!key || seen.has(key)) continue
      if (key.length < 4 && !/^\d{2,4}$/.test(key)) continue
      seen.add(key)
      out.push(parent)
    }
  }
  return out
}
