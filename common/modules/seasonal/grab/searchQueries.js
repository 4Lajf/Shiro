import { isLatinSearchable, stripSeasonWords, INT_TO_ROMAN, foldAlnum, isCrypticSearchNick, searchQueryDedupeKey, seasonOrdinalLabel, hasYearSearchTag, stripYearSearchTag, isTranslationExtensionStem, partSplitNumber } from './titleNormalize.js'
import { allowedSearchEpisodes, preferredSearchEpisode } from './episodeMapping.js'
import { groupLadder } from './filters.js'

/**
 * Capture-first query order (tight maxQueries budgets — Nyaa uses 4):
 * 1 bare stem → dashed-ep → SxxExx → alt dashed / 2nd bare → padded → group hint.
 * A second bare stem before episode forms burned slots on dead nicknames
 * (e.g. "nigoriri") and never reached working S01E02 queries.
 */
const DEFAULT_MAX = 5

/** English function/content words — primary with these usually has a separate Erai romaji line. */
const ENGLISHY_TITLE_RE =
  /\b(?:the|of|and|a|an|to|for|with|from|into|your|you|how|cheer|love|girl|friend|girlfriend|boyfriend|paradise|knight|world|return|prince|story|my)\b/i

/** Strong English content — excludes JP morphology particles that also appear in ENGLISHY (`to`/`a`/`an`). */
const STRONG_ENGLISH_RE =
  /\b(?:the|of|and|with|from|into|your|you|how|cheer|love|girl|friend|girlfriend|boyfriend|paradise|knight|world|return|prince|story|my)\b/i

/**
 * True for English AL glosses. False for JP romaji that only trip ENGLISHY via particle "to"
 * ("Yamada-kun to Lv999 no Koi wo Suru").
 * @param {string} q
 */
function isEnglishyGloss (q) {
  const body = String(stripSeasonWords(String(q || '')).body || q || '')
  if (!body) return false
  // Contracted / gerund English openers ("I'm Quitting Heroing") — not JP romaji.
  if (/^(?:i\s+m|im|i\s+am|we\s+are|lets|let\s+s)\b/i.test(body)) return true
  if (/\b(?:quitting|heroing|starting|slaying|reincarnated|isekai'?d)\b/i.test(body)) {
    return !/\b(?:no|wa|wo|ga|ni|kun|chan|san)\b/i.test(body)
  }
  // JP particle titles ("Adachi to Shimamura", "X no Y") — "to"/"a" are not English here
  // when no strong English content words are present.
  if (/\b(?:no|wa|wo|ga|ni|mo|to)\b/i.test(body) && !STRONG_ENGLISH_RE.test(body)) {
    return false
  }
  // Reduplicated English brands ("Girlfriend Girlfriend") — compounds are one token each.
  {
    const toks = body.split(/\s+/).filter(Boolean)
    if (
      toks.length === 2 &&
      foldAlnum(toks[0]) === foldAlnum(toks[1]) &&
      foldAlnum(toks[0]).length >= 6 &&
      !/\b(?:no|wa|wo|ga|ni|mo|to)\b/i.test(body)
    ) {
      return true
    }
  }
  if (!ENGLISHY_TITLE_RE.test(body)) return false
  // Honorific + JP particles: "to"/"a"/"an" are romaji morphology, not English gloss markers
  if (
    /\b(?:kun|chan|san|sama|senpai)\b/i.test(body) &&
    /\b(?:no|wa|wo|ga|ni|mo)\b/i.test(body)
  ) {
    return STRONG_ENGLISH_RE.test(body)
  }
  return true
}

/**
 * One-word English titles that drown in Nyaa noise ("…in Another World").
 * Budget must promote group-scoped dashed queries early.
 * @param {string} q
 */
export function isUltraGenericSearchStem (q) {
  const body = String(stripSeasonWords(String(q || '').trim()).body || q || '').trim()
  const toks = body.split(/\s+/).filter(Boolean)
  if (toks.length !== 1) return false
  return /^(?:another|angel|devil|hell|eden|ghost|chaos|destiny|freedom|legend|miracle|phantom|shadow|spirit|storm|wonder|blood|future|forever)$/i.test(
    foldAlnum(body)
  )
}

/**
 * Short 2-token franchise stems with an abbreviated head ("Dr Stone") — sequel
 * seasons flood bare/dashed Nyaa pages; promote group-scoped dashed like
 * ultra-generic one-words. Skip ordinary 2-token titles ("yani neko", "viral hit").
 * @param {string} q
 */
export function isSequelFloodProneStem (q) {
  if (isUltraGenericSearchStem(q)) return true
  const body = String(stripSeasonWords(String(q || '').trim()).body || q || '').trim()
  const toks = body.split(/\s+/).filter(Boolean)
  if (toks.length !== 2) return false
  const k = foldAlnum(body)
  if (k.length < 6 || k.length > 12) return false
  // Abbreviated brand head (Dr / Mr / One…) — not "yani"/"viral"/"fire"
  return toks[0].replace(/\./g, '').length <= 3
}

/**
 * "Kimetsu no Yaiba"-style S1: 3-token particle romaji primary. Bare/dashed Nyaa
 * pages are sequel-flooded; KEY_GROUPS only rank with group-scoped queries.
 * @param {string} q
 */
export function isParticleTripletFranchiseStem (q) {
  const body = String(stripSeasonWords(String(q || '').trim()).body || q || '').trim()
  const toks = body.split(/\s+/).filter(Boolean)
  return toks.length === 3 && /^(?:no|wa|wo|ga|ni)$/i.test(toks[1])
}

/** Romance-locale AL synonyms that burn S2 budget slots (PT/ES/…). */
const ROMANCE_GLOSS_RE =
  /(?:^(?:el|la|le)\s+\w{3,}\b|\b(?:uma\s+vida|o\s+lobo|imortal|spirala|ospite|indesiderato|pasozyt|maxime|ganhei|outro\s+mundo|imbativel|apelao|poder\s+apelao|as\s+ben[cç]a\w*|ben[cç][aã]os?|un\s+mundo\s+maravill\w*|sois\s+beni|b[eé]ni\s+monde|neste\s+mundo\s+maravilh\w*|minha\s+hist[oó]ria|hist[oó]ria\s+de\s+amor|mon\s+histoire|histoire\s+d|amour\s+avec|nivel\s+\d+)\b)/i

/** JP-particle dumps Erai indexes — exclude Romance "no"/"de" alone. */
const JP_PARTICLE_DUMP_RE = /\b(?:wa|wo|ga|ni|suru|sareta|tensei|juu|sama)\b/i

/**
 * Short nick that is only a near-edit crumb of a romaji token (jukishi ⊂ juukishi),
 * not an independent scene brand (iseleve / madome / eiyuuou).
 * @param {string} nickKey foldAlnum nick
 * @param {string} dump
 */
function isNearCrumbOfDump (nickKey, dump) {
  const nk = String(nickKey || '')
  if (nk.length < 5) return true
  for (const t of String(dump || '').split(/\s+/).filter(Boolean)) {
    const k = foldAlnum(t)
    if (k.length < nk.length || k.length - nk.length > 2) continue
    if (k === nk) return true
    // One-char insert/delete (juukishi ↔ jukishi)
    if (k.length === nk.length + 1) {
      for (let i = 0; i < k.length; i++) {
        if (k.slice(0, i) + k.slice(i + 1) === nk) return true
      }
    }
    if (nk.length === k.length + 1) {
      for (let i = 0; i < nk.length; i++) {
        if (nk.slice(0, i) + nk.slice(i + 1) === k) return true
      }
    }
  }
  return false
}

/**
 * Prefer JP-particle romaji over PT gloss / short nicks when English leads.
 * @param {string} primaryBody
 * @param {string[]} pool
 * @returns {string | null}
 */
function findJpParticleDivergent (primaryBody, pool) {
  const pk = foldAlnum(primaryBody)
  /** @param {string} b */
  const ok = (b) => {
    const body = stripSeasonWords(b).body || b
    const k = foldAlnum(body)
    if (!k || k === pk) return false
    if (pk.startsWith(k) || k.startsWith(pk)) return false
    if (ROMANCE_GLOSS_RE.test(body)) return false
    const toks = String(body).trim().split(/\s+/).filter(Boolean)
    // Include "mo" (kanojo mo kanojo) — not only classic no/wa/wo particles.
    return toks.length >= 3 && /\b(?:no|wa|wo|ga|ni|mo|kara|made|to)\b/i.test(body)
  }
  return pool.find(ok) || null
}

/**
 * Single-token scene romaji (jigokuraku) when an English gloss leads.
 * @param {string} primaryBody
 * @param {string[]} pool
 * @returns {string | null}
 */
function findCrypticRomajiAlt (primaryBody, pool) {
  const pk = foldAlnum(primaryBody)
  return (
    pool.find((b) => {
      if (!isCrypticSearchNick(b)) return false
      const body = String(stripSeasonWords(b).body || b).trim()
      const k = foldAlnum(body)
      if (!k || k === pk) return false
      const toks = body.split(/\s+/).filter(Boolean)
      return toks.length === 1 && k.length >= 8 && k.length < 12
    }) || null
  )
}

/**
 * Two-token English gloss + romaji twin sharing the tail ("Otaku Elf" / "Edomae Elf").
 * Erai indexes the romaji line — must land in the Nyaa 4-query budget.
 * @param {string} primaryBody
 * @param {string[]} pool
 * @returns {string | null}
 */
function findSharedTailDivergentAlt (primaryBody, pool) {
  const raw = String(stripSeasonWords(primaryBody).body || primaryBody || '').trim()
  const pToks = raw.split(/\s+/).filter(Boolean)
  if (pToks.length !== 2) return null
  const pk = foldAlnum(raw)
  const tail = foldAlnum(pToks[1])
  if (!pk || tail.length < 3) return null
  return (
    pool.find((b) => {
      const body = String(stripSeasonWords(b).body || b || '').trim()
      const toks = body.split(/\s+/).filter(Boolean)
      if (toks.length !== 2) return false
      const k = foldAlnum(body)
      if (!k || k === pk) return false
      if (foldAlnum(toks[1]) !== tail) return false
      if (foldAlnum(toks[0]) === foldAlnum(pToks[0])) return false
      // Ultra-short heads ("np" for NegaPosi) are abbreviations, not english↔romaji
      // twins — treating them as shared-tail skips S01E01 for WEB groups.
      const h0 = foldAlnum(pToks[0])
      const h1 = foldAlnum(toks[0])
      if (h0.length < 4 || h1.length < 4) return false
      // Longer brand of the same head ("otaku" would not match; keep for safety)
      if (h0.startsWith(h1) || h1.startsWith(h0)) return false
      // Near-spelling heads (elfen/elfic song) are twin glosses, not english↔romaji
      if (isNearSpellingVariant(pToks[0], toks[0])) return false
      if (ROMANCE_GLOSS_RE.test(body)) return false
      return true
    }) || null
  )
}
/**
 * @typedef {Object} SearchQuerySpec
 * @property {string} q
 * @property {'preferred_episode'|'group_hint'|'alt_episode'|'alt_title'|'season_episode'|'bare_stem'} role
 * @property {string} label
 * @property {number} [episode]
 * @property {string} [groupHint]
 */

/**
 * Prefer SubsPlease "S2", then ordinal, then Roman when collapsing same-body season duplicates.
 * @param {string} q
 * @returns {number}
 */
function seasonFormRank (q) {
  if (/\bS\d{1,2}\b/i.test(q)) return 0
  if (/\b\d+(?:st|nd|rd|th)\s+season\b/i.test(q)) return 1
  if (/\bseason\s+\d+\b/i.test(q)) return 2
  if (/\b(?:II|III|IV|V|VI|VII|VIII|IX|X)\b/i.test(q)) return 3
  return 4
}

/**
 * Spelling twins (caramelise / carameliser) must not burn the alt Nyaa slot.
 * Keep intentional distinct forms (Ameiro vs Ame-iro) via searchQueryDedupeKey.
 * @param {string} bodyA
 * @param {string} bodyB
 */
function isNearSpellingVariant (bodyA, bodyB) {
  const da = searchQueryDedupeKey(bodyA)
  const db = searchQueryDedupeKey(bodyB)
  if (
    da !== db &&
    (
      String(da).startsWith('iro-split:') ||
      String(db).startsWith('iro-split:') ||
      String(da).startsWith('compound-split:') ||
      String(db).startsWith('compound-split:')
    )
  ) {
    return false
  }
  const a = foldAlnum(bodyA)
  const b = foldAlnum(bodyB)
  if (!a || !b) return false
  if (a === b) return true
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a]
  if (!longer.startsWith(shorter)) return false
  return longer.length - shorter.length <= 2
}

/**
 * Colon-arc sequels (Saihate no Paladin: Tetsusabi…) — franchise head before ":"
 * for Erai/ASW "Title - 01" without S2.
 * @param {import('./types.js').GrabTarget} target
 * @returns {string}
 */
function colonArcFranchiseHead (target) {
  const pool = [
    ...(target.titles || []),
    ...(target.searchQueries || []),
    target.title,
    target.english
  ].filter(Boolean)
  /** @type {string[]} */
  const heads = []
  for (const raw of pool) {
    const s = String(raw)
    if (stripSeasonWords(s).season) continue
    let head = ''
    if (/[:：]\s*\S/.test(s)) {
      head = s.split(/[:：]/)[0].trim()
    } else {
      // Dash-arc sequels ("Kuma Kuma Kuma Bear - Punch!") — franchise head for S{n}
      const dash = s.match(/^(.+?)\s[-–—]\s*[A-Za-z][A-Za-z0-9']{2,15}[!?.…]*\s*$/)
      if (dash?.[1]) head = dash[1].trim()
    }
    if (!head) continue
    const body = stripSeasonWords(head).body || head
    const toks = String(body).trim().split(/\s+/).filter(Boolean)
    // Single-token brands ("KanColle") only for the arc-body + S{n} dual path —
    // bare "KanColle - 01" alone is too generic (hits S1).
    if (toks.length === 1 && foldAlnum(body).length >= 7 && isLatinSearchable(body)) {
      heads.push(body)
      continue
    }
    if (toks.length >= 2 && isLatinSearchable(body)) heads.push(body)
  }
  if (!heads.length) return ''
  const enFn =
    /\b(?:the|of|and|a|an|to|for|with|from|into|you|your|how|cheer|love|girl|friend|lord|rust|mountains)\b/i
  return heads.find((h) => !enFn.test(h)) || heads[0]
}

/** @param {string} q */
function seasonFormClass (q) {
  if (/\bS\d{1,2}\b/i.test(q)) return 's'
  if (/\b(?:II|III|IV|V|VI|VII|VIII|IX|X)\b/i.test(q)) return 'roman'
  if (/\b\d+(?:st|nd|rd|th)\s+season\b/i.test(q)) return 'ord'
  if (/\bseason\s+\d+\b/i.test(q)) return 'season'
  return 'bare'
}

/**
 * Distinct title bodies for query bases (collapse "… S2" / "… II" duplicates).
 * Season markers stay distinct so S2 + II + 2nd Season can all feed the Nyaa budget.
 * @param {string[]} raw
 * @returns {string[]}
 */
export function searchBases (raw) {
  const all = (raw || []).filter(isLatinSearchable)
  const useful = all.filter((q) => !isCrypticSearchNick(q))
  // Keep a leading glued AL compound ("elfenlied") even when it looks cryptic —
  // otherwise translation glosses ("elfen song") starve the only working stem.
  const lead = all[0]
  const list =
    useful.length &&
    lead &&
    isCrypticSearchNick(lead) &&
    !useful.some((u) => foldAlnum(u) === foldAlnum(lead))
      ? [lead, ...useful]
      : useful.length
        ? useful
        : all
  /** @type {string[]} */
  const out = []
  for (const q of list) {
    const bodyKey = searchQueryDedupeKey(stripSeasonWords(q).body || q)
    if (!bodyKey || foldAlnum(stripSeasonWords(q).body || q).length < 4) continue
    const form = seasonFormClass(q)
    const idx = out.findIndex((x) => {
      const xb = searchQueryDedupeKey(stripSeasonWords(x).body || x)
      return xb === bodyKey && seasonFormClass(x) === form
    })
    if (idx >= 0) {
      if (seasonFormRank(q) < seasonFormRank(out[idx])) out[idx] = q
      continue
    }
    if (out.length >= 5) continue
    out.push(q)
  }
  // Bare short AL titles (Uzumaki / elfenlied) must lead when a localized two-token
  // extension exists ("uzumaki spirala", "elfen song") — do not promote scene nicks.
  const canon = all.find((q) => {
    const toks = String(q || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
    if (toks.length !== 1 || stripSeasonWords(q).season) return false
    const k = foldAlnum(q)
    if (k.length < 4 || k.length >= 14) return false
    return all.some((other) => isTranslationExtensionStem(other, all))
  })
  if (canon && all.some((other) => isTranslationExtensionStem(other, [canon, ...all]))) {
    const k = foldAlnum(canon)
    const rest = out.filter((q) => foldAlnum(q) !== k)
    out.length = 0
    out.push(canon, ...rest)
    if (out.length > 5) out.length = 5
  }
  // Gloss extensions stay in `all` as promotion signal, but must not burn Nyaa bases
  // ("beastars o lobo bom - 01" when bare beastars already fills the budget).
  {
    const withoutGloss = out.filter((q) => !isTranslationExtensionStem(q, all))
    if (withoutGloss.length && withoutGloss.length < out.length) {
      out.length = 0
      out.push(...withoutGloss)
    }
  }
  // Drop Romance-locale synonyms when an English/romaji stem already exists.
  {
    const withoutRomance = out.filter((q) => !ROMANCE_GLOSS_RE.test(stripSeasonWords(q).body || q))
    if (withoutRomance.length && withoutRomance.length < out.length) {
      out.length = 0
      out.push(...withoutRomance)
    }
  }
  // Short English primary (Hell's Paradise) + long cryptic romaji (jigokuraku):
  // re-add the romaji as an alt base so Erai "Jigokuraku - 01" fits the budget.
  // Also short brands (Keijo, 5–9 chars) when the primary is a multi-word English gloss.
  // Skip glued prefix nicks (kokoroco ⊂ kokoro connect) and crumbs of the primary.
  {
    const primary = out[0]
    const pToks = primary
      ? String(stripSeasonWords(primary).body || primary).trim().split(/\s+/).filter(Boolean)
        .length
      : 0
    if (primary && pToks >= 2 && pToks <= 4) {
      const pk = foldAlnum(stripSeasonWords(primary).body || primary)
      const englishPrimary = isEnglishyGloss(String(stripSeasonWords(primary).body || primary))
      const solo = all.find((q) => {
        if (!isCrypticSearchNick(q)) return false
        const body = stripSeasonWords(q).body || q
        const toks = String(body).trim().split(/\s+/).filter(Boolean)
        const k = foldAlnum(body)
        // jigokuraku-class (10–11) always; shorter brands only vs English glosses
        if (toks.length !== 1 || k.length < 5 || k.length >= 12) return false
        if (k.length < 10 && !(englishPrimary && pToks >= 3)) return false
        if (pk.includes(k)) return false
        // Glued prefix nick of a multi-word stem in the pool
        if (
          all.some((other) => {
            if (other === q || isCrypticSearchNick(other)) return false
            const ok = foldAlnum(stripSeasonWords(other).body || other)
            return ok.startsWith(k) && ok.length > k.length + 3
          })
        ) {
          return false
        }
        return true
      })
      if (solo && !out.some((x) => foldAlnum(x) === foldAlnum(solo))) {
        // Prefer short brand over English descriptive gloss as the Nyaa primary —
        // but not when a solid multi-token romaji alt exists (kanokari vs kanojo okarishimasu).
        const solidRomaji = useful.some((q) => {
          if (isCrypticSearchNick(q) || isEnglishyGloss(q)) return false
          const body = String(stripSeasonWords(q).body || q).trim()
          const toks = body.split(/\s+/).filter(Boolean)
          if (toks.length >= 2 && toks.length <= 5) return true
          // Long JP-particle dumps also beat dead nicks (Classroom of the Elite /
          // Adachi to Shimamura).
          return (
            toks.length >= 3 &&
            toks.length <= 8 &&
            /\b(?:no|wa|wo|ga|ni|mo|to)\b/i.test(body) &&
            foldAlnum(body).length >= 16
          )
        })
        if (englishPrimary && pToks >= 3 && foldAlnum(solo).length < 10 && !solidRomaji) {
          out.unshift(solo)
        } else if (!solidRomaji) {
          // Solid JP dump already in the pool — dead nicks (kisekoi / youjitsu) must not
          // burn the 4th Nyaa bare slot.
          out.push(solo)
        }
      }
    }
  }
  // Branded single-token franchise S{n} ("kancolle S2") looks cryptic (<12 chars) but
  // ASW/SubsPlease index it when colon-arc supersets exist — keep as alt, not primary.
  {
    const brand = all.find((q) => {
      if (!/\bS\d{1,2}\b/i.test(q)) return false
      if (!isCrypticSearchNick(q)) return false
      const body = stripSeasonWords(q).body || q
      const toks = String(body).trim().split(/\s+/).filter(Boolean)
      const k = foldAlnum(body)
      if (toks.length !== 1 || k.length < 7 || k.length >= 12) return false
      return all.some((other) => {
        if (other === q) return false
        const ok = foldAlnum(stripSeasonWords(other).body || other)
        return ok.startsWith(k) && ok.length > k.length + 8
      })
    })
    if (brand && !out.some((x) => foldAlnum(x) === foldAlnum(brand))) out.push(brand)
  }
  // English franchise primary (Demon Slayer) + JP-particle romaji (Kimetsu no Yaiba):
  // Erai indexes the romaji line — lead with it so Nyaa page-1 is not English-only.
  // Season >1 keeps English/romaji dual paths (Fumetsu / To Your Eternity).
  {
    const primary = out[0]
    if (primary) {
      const pBody = String(stripSeasonWords(primary).body || primary).trim()
      const pToks = pBody.split(/\s+/).filter(Boolean)
      const seasonTagged = seasonFormClass(primary) !== 'bare'
      const jpLead = useful.find((q) => {
        if (foldAlnum(q) === foldAlnum(primary)) return false
        if (isEnglishyGloss(q)) return false
        if (seasonFormClass(q) !== seasonFormClass(primary) && seasonTagged) return false
        const body = String(stripSeasonWords(q).body || q).trim()
        const toks = body.split(/\s+/).filter(Boolean)
        return (
          toks.length >= 3 &&
          toks.length <= 5 &&
          /\b(?:no|wa|wo|ga|ni|mo|to)\b/i.test(body) &&
          !foldAlnum(body).startsWith(foldAlnum(pBody))
        )
      })
      if (
        jpLead &&
        !seasonTagged &&
        pToks.length === 2 &&
        !/\b(?:no|wa|wo|ga|ni)\b/i.test(pBody) &&
        !isCrypticSearchNick(primary)
      ) {
        const leadKey = searchQueryDedupeKey(jpLead)
        const rest = out.filter((q) => searchQueryDedupeKey(q) !== leadKey)
        out.length = 0
        out.push(jpLead, ...rest)
        if (out.length > 5) out.length = 5
      }
    }
  }
  // Long English gloss primary ("Welcome to Irabu's Office" / "Misfit of Demon King
  // Academy") + compact romaji: scene indexes the romaji — lead with it.
  {
    const primary = out[0]
    if (primary) {
      const pBody = String(stripSeasonWords(primary).body || primary).trim()
      const pToks = pBody.split(/\s+/).filter(Boolean)
      // 3-token English "X and Y" ↔ JP-particle "X to Y" twin (Erai indexes the to form).
      if (
        seasonFormClass(primary) === 'bare' &&
        pToks.length === 3 &&
        isEnglishyGloss(pBody) &&
        /\band\b/i.test(pBody) &&
        !isCrypticSearchNick(primary)
      ) {
        const andToTwin = useful.find((q) => {
          if (foldAlnum(q) === foldAlnum(primary)) return false
          if (isCrypticSearchNick(q) || isEnglishyGloss(q)) return false
          const body = String(stripSeasonWords(q).body || q).trim()
          const toks = body.split(/\s+/).filter(Boolean)
          if (toks.length !== 3 || !/\bto\b/i.test(body)) return false
          return (
            foldAlnum(pToks[0]) === foldAlnum(toks[0]) &&
            foldAlnum(pToks[2]) === foldAlnum(toks[2])
          )
        })
        if (andToTwin) {
          const leadKey = searchQueryDedupeKey(andToTwin)
          const rest = out.filter((q) => searchQueryDedupeKey(q) !== leadKey)
          out.length = 0
          out.push(andToTwin, ...rest)
          if (out.length > 5) out.length = 5
        }
      }
      if (
        seasonFormClass(primary) === 'bare' &&
        pToks.length >= 4 &&
        isEnglishyGloss(pBody) &&
        !isCrypticSearchNick(primary)
      ) {
        const romajiCandidates = useful.filter((q) => {
          if (foldAlnum(q) === foldAlnum(primary)) return false
          if (isCrypticSearchNick(q) || isEnglishyGloss(q)) return false
          if (ROMANCE_GLOSS_RE.test(stripSeasonWords(q).body || q)) return false
          const body = String(stripSeasonWords(q).body || q).trim()
          const toks = body.split(/\s+/).filter(Boolean)
          const k = foldAlnum(body)
          if (toks.length === 2 && k.length >= 10 && k.length <= 24) return true
          if (
            toks.length >= 3 &&
            toks.length <= 8 &&
            /\b(?:no|wa|wo|ga|ni|mo|to)\b/i.test(body) &&
            k.length >= 12 &&
            k.length <= 48
          ) {
            const nickCrumb = all.some((nick) => {
              if (!isCrypticSearchNick(nick)) return false
              const nk = foldAlnum(stripSeasonWords(nick).body || nick)
              return nk.length >= 5 && nk.length < 12 && k.startsWith(nk)
            })
            return !nickCrumb
          }
          return false
        })
        // Prefer compact 2-token scene titles (yuusha yamemasu) over long subtitle dumps
        const romajiLead =
          romajiCandidates.find((q) => {
            const toks = String(stripSeasonWords(q).body || q)
              .trim()
              .split(/\s+/)
              .filter(Boolean)
            return toks.length === 2
          }) || romajiCandidates[0]
        if (romajiLead) {
          const leadKey = searchQueryDedupeKey(romajiLead)
          const rest = out.filter((q) => searchQueryDedupeKey(q) !== leadKey)
          out.length = 0
          out.push(romajiLead, ...rest)
          if (out.length > 5) out.length = 5
        }
      }
    }
  }
  // Intentional Nyaa spelling twins (Ame-iro / ooyuki umi) stay beside the glued
  // primary as bases[1] — otherwise English burns the alt episode slot.
  {
    const primary = out[0]
    if (primary && seasonFormClass(primary) === 'bare') {
      const pBody = stripSeasonWords(primary).body || primary
      const pKey = searchQueryDedupeKey(pBody)
      const twin = all.find((q) => {
        const body = stripSeasonWords(q).body || q
        if (foldAlnum(body) !== foldAlnum(pBody)) return false
        return searchQueryDedupeKey(body) !== pKey
      })
      if (twin) {
        const twinKey = searchQueryDedupeKey(twin)
        const rest = out.filter((q) => {
          const k = searchQueryDedupeKey(q)
          return k !== twinKey && k !== pKey
        })
        out.length = 0
        out.push(primary, twin, ...rest)
        if (out.length > 5) out.length = 5
      }
    }
  }
  // Long English/romaji dumps (≥5 tokens), or short English (3–4) + long romaji dump:
  // promote one scene nick into bases[1] so Erai/SubsPlease "madome - 02" / "eiyuuou - 01"
  // land in the Nyaa budget. Keep spaced romaji as bases[2].
  // Also mid JP phrase primary (2 toks) that is a tail of a long dump ("shuraba sugiru"
  // ⊂ full OreShura romaji) — HorribleSubs indexes the glued nick ("oreshura").
  const primaryToks = out[0]
    ? String(stripSeasonWords(out[0]).body || out[0]).trim().split(/\s+/).filter(Boolean).length
    : 0
  const primaryKey = out[0] ? foldAlnum(stripSeasonWords(out[0]).body || out[0]) : ''
  const hasLongRomaji = useful.some((q) => {
    const toks = String(stripSeasonWords(q).body || q)
      .trim()
      .split(/\s+/)
      .filter(Boolean)
    return toks.length >= 6
  })
  const primaryInLongDump =
    primaryKey.length >= 8 &&
    useful.some((q) => {
      const toks = String(stripSeasonWords(q).body || q)
        .trim()
        .split(/\s+/)
        .filter(Boolean)
      if (toks.length < 6) return false
      const k = foldAlnum(q)
      return k.includes(primaryKey) && k.length > primaryKey.length + 8
    })
  if (
    primaryToks >= 5 ||
    (primaryToks >= 3 && primaryToks <= 4 && hasLongRomaji) ||
    (primaryToks === 2 && hasLongRomaji && primaryInLongDump)
  ) {
    const nick = all.find((q) => {
      if (!isCrypticSearchNick(q)) return false
      const body = stripSeasonWords(q).body || q
      const toks = String(body).trim().split(/\s+/).filter(Boolean)
      const n = foldAlnum(body).length
      // Single-token scene nicks (madome / eiyuuou) — not two-token "ichigeki ane"
      return toks.length === 1 && n >= 6 && n < 14
    })
    if (nick && !out.some((x) => foldAlnum(x) === foldAlnum(nick))) {
      const altToks = out[1]
        ? String(stripSeasonWords(out[1]).body || out[1]).trim().split(/\s+/).filter(Boolean).length
        : 0
      const solidShortAlt =
        out[1] && !isCrypticSearchNick(out[1]) && altToks >= 2 && altToks < 4
      // Promote glued scene nick over long romaji dumps; never displace short solid alts
      // (machikado mazoku). Skip unrelated dead nicks (kisekoi / youjitsu) when a solid
      // JP-particle dump is already primary — keep nicks that are crumbs of that dump
      // (eiyuuou ⊂ eiyuuou bu wo… / oreshura).
      const nickKey = foldAlnum(stripSeasonWords(nick).body || nick)
      const primaryKeyFull = foldAlnum(stripSeasonWords(out[0]).body || out[0])
      const primaryHead = foldAlnum(
        String(stripSeasonWords(out[0]).body || out[0] || '')
          .trim()
          .split(/\s+/)
          .filter(Boolean)[0] || ''
      )
      const nickOfPrimary =
        nickKey.length >= 5 &&
        (primaryKeyFull.includes(nickKey) ||
          (primaryHead.length >= 3 && nickKey.startsWith(primaryHead)) ||
          useful.some((q) => {
            const ok = foldAlnum(stripSeasonWords(q).body || q)
            return ok.includes(nickKey) && ok.length > nickKey.length + 4
          }))
      const primaryIsSolidJp =
        !isCrypticSearchNick(out[0]) &&
        /\b(?:no|wa|wo|ga|ni|mo|to)\b/i.test(
          String(stripSeasonWords(out[0]).body || out[0] || '')
        )
      if (!solidShortAlt && !(primaryIsSolidJp && !nickOfPrimary)) {
        out.splice(1, 0, nick)
        const romaji = useful
          .filter((q) => foldAlnum(q) !== foldAlnum(out[0]) && foldAlnum(q) !== foldAlnum(nick))
          .filter((q) => !ROMANCE_GLOSS_RE.test(stripSeasonWords(q).body || q))
          .sort((a, b) => {
            // Prefer JP-particle romaji dumps (Erai) over alternate English blurbs
            // (and over PT "no mundo" false positives). Prefer earlier AL/searchPriority
            // over longer alternate readings (Bisque Doll before Kisekae Ningyou).
            const jp = (s) => (JP_PARTICLE_DUMP_RE.test(s) ? 1 : 0)
            const sep = (s) => (String(s).match(/\s+/g) || []).length
            const origin = (s) => {
              const k = foldAlnum(s)
              const i = all.findIndex((x) => foldAlnum(x) === k)
              return i < 0 ? 999 : i
            }
            return jp(b) - jp(a) || sep(b) - sep(a) || origin(a) - origin(b) || b.length - a.length
          })[0]
        if (romaji) out[2] = romaji
        if (out.length > 5) out.length = 5
      }
    }
  }
  // Guarantee Erai season forms for the primary body (multi-lang S2 pool can crowd out II).
  if (out[0]) {
    const { body: primaryBody, season: primarySeason } = stripSeasonWords(out[0])
    const sn = primarySeason || 0
    if (sn > 1 && primaryBody) {
      const primaryKey = foldAlnum(primaryBody)
      const roman = INT_TO_ROMAN[sn]
      const sameBody = (q) => foldAlnum(stripSeasonWords(q).body || q) === primaryKey
      const ensure = (q) => {
        if (!q || out.some((x) => foldAlnum(x) === foldAlnum(q))) return
        // Prefer displacing short same-franchise crumbs ("girlfriend" ⊂ primary), never
        // a JP-particle divergent S{n} ("kanojo mo kanojo S2") needed for Erai Season N.
        const crumbIdx = out.findIndex((x, i) => {
          if (i === 0 || seasonFormClass(x) !== 's' || sameBody(x)) return false
          const xb = foldAlnum(stripSeasonWords(x).body || x)
          return primaryKey.startsWith(xb) || xb.startsWith(primaryKey)
        })
        if (crumbIdx >= 0) {
          out[crumbIdx] = q
          return
        }
        if (out.length < 5) {
          out.push(q)
          return
        }
        const weakIdx = [...out.keys()].reverse().find((i) => {
          if (i === 0 || sameBody(out[i])) return false
          const body = String(stripSeasonWords(out[i]).body || out[i] || '')
          return !/\b(?:no|wa|wo|ga|ni|mo|to|kara|made)\b/i.test(body)
        })
        if (weakIdx != null) out[weakIdx] = q
      }
      if (roman) {
        ensure(all.find((q) => sameBody(q) && new RegExp(`\\b${roman}\\b`, 'i').test(q)))
      }
      ensure(all.find((q) => sameBody(q) && /\b\d+(?:st|nd|rd|th)\s+season\b/i.test(q)))
    }
  }
  return out
}

/**
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} settings
 * @param {{ maxQueries?: number, bareStem?: boolean }} [opts]
 * @returns {SearchQuerySpec[]}
 */
export function buildSearchQueries (target, settings, opts = {}) {
  const maxQueries = Math.max(1, Number(opts.maxQueries) || DEFAULT_MAX)
  // Prefer bare stem + post-filter; episode-AND queries are fallbacks.
  const bareStem = opts.bareStem !== false
  const allowed = allowedSearchEpisodes(target)
  const preferredEp = preferredSearchEpisode(target)
  const ladder = groupLadder(target, settings).filter((g) => g != null)
  const group = ladder[0] || target.preferredGroup || settings.groups?.[0]
  const res = target.resolution || settings.resolution
  const seasonNum = Number(target.seasonHint)
  const hasSeason = Number.isFinite(seasonNum) && seasonNum > 0
  const seasonKnown = hasSeason && seasonNum > 1
  // Unknown season: still try S01Exx (DKB / ToonsHub style) when emitting season forms
  const sxxSeason = hasSeason ? seasonNum : (bareStem ? 1 : 0)
  const seasonPad = sxxSeason > 0 ? String(sxxSeason).padStart(2, '0') : ''
  const bases = searchBases(target.searchQueries?.length ? target.searchQueries : target.titles)

  /** @type {SearchQuerySpec[]} */
  const out = []
  /**
   * @param {string} q
   * @param {Omit<SearchQuerySpec, 'q'>} meta
   */
  const push = (q, meta) => {
    const s = String(q || '').trim()
    if (s && !out.some((x) => x.q === s)) out.push({ q: s, ...meta })
  }

  const epForms = (n) => {
    const bare = String(n)
    const pad = bare.padStart(2, '0')
    return { bare, pad }
  }

  const seasonEpStem = bases[0] ? (stripSeasonWords(bases[0]).body || bases[0]) : ''
  const altSeasonEpStem = bases[1] ? (stripSeasonWords(bases[1]).body || bases[1]) : ''
  // Episode AND-queries: drop premiere year (SubsPlease/Erai use "Show - 01", not "Show 2025 - 01")
  const epPrimary = stripYearSearchTag(seasonEpStem) || seasonEpStem
  const epAlt = stripYearSearchTag(altSeasonEpStem) || altSeasonEpStem
  const altEp = allowed.find((n) => n !== preferredEp)
  const continuousAbsEarly =
    altEp != null &&
    preferredEp != null &&
    altEp - preferredEp >= 8
  const jpAltEarly =
    seasonKnown && isEnglishyGloss(epPrimary)
      ? findJpParticleDivergent(epPrimary, [...bases, ...(target.searchQueries || [])]) ||
        findCrypticRomajiAlt(epPrimary, [...bases, ...(target.searchQueries || [])])
      : null

  // S1 "Kimetsu no Yaiba" + English "Demon Slayer": skip bare so Erai/HS group
  // hints and the English alt all fit the 4-query Nyaa budget. Only when AL lists
  // the English franchise before the particle romaji (not Oshi glosses).
  const particleFranchiseFlood =
    !seasonKnown &&
    isParticleTripletFranchiseStem(bases[0] || '') &&
    (() => {
      const sq = target.searchQueries || []
      const enIdx = sq.findIndex((s) => {
        const body = String(stripSeasonWords(s).body || s || '').trim()
        const toks = body.split(/\s+/).filter(Boolean)
        return (
          toks.length === 2 &&
          !/\b(?:no|wa|wo|ga|ni)\b/i.test(body) &&
          !isCrypticSearchNick(s)
        )
      })
      const partIdx = sq.findIndex((s) => isParticleTripletFranchiseStem(s))
      return enIdx >= 0 && partIdx >= 0 && enIdx < partIdx
    })()

  // —— 1. Primary bare stem only (alt bare comes after episode forms) ——
  // Season >1: emit S{n} once first; Roman II is deferred so an alt year/body stem
  // still fits in the Nyaa 4-query budget.
  // Continuous English + JP romaji: skip bare so Season N (Erai) + S{n} (SubsPlease) both fit.
  // Exception: named arc primaries ("… of the Dead") already isolate the season — keep bare.
  // Do not treat ordinary English franchise blurbs / "Title 2" as arc-bare (Konosuba S2).
  const primaryIsArcBare =
    !!bases[0] &&
    seasonKnown &&
    bases[0].split(/\s+/).filter(Boolean).length >= 3 &&
    !/\bS\d{1,2}\b/i.test(bases[0]) &&
    !/\b\d+(?:st|nd|rd|th)\s+season\b|\bseason\s+\d+\b/i.test(bases[0]) &&
    /\bof\s+the\s+[a-z]{3,}\b/i.test(String(stripSeasonWords(bases[0]).body || bases[0]))
  if (
    bareStem &&
    bases[0] &&
    !(continuousAbsEarly && jpAltEarly && !primaryIsArcBare) &&
    !particleFranchiseFlood
  ) {
    if (seasonKnown && seasonEpStem) {
      // Prefer "Title 2nd Season" bare when that is the primary base (Erai-raws style)
      if (/\b\d+(?:st|nd|rd|th)\s+season\b|\bseason\s+\d+\b/i.test(bases[0])) {
        push(bases[0], {
          role: 'bare_stem',
          label: 'Bare ordinal season stem'
        })
      } else if (primaryIsArcBare) {
        // Colon/question-arc titles already isolate the season — don't force S{n}
        push(bases[0], {
          role: 'bare_stem',
          label: 'Bare arc season stem'
        })
      } else if (new RegExp(`(?:^|\\s)${seasonNum}$`).test(String(bases[0]).trim())) {
        // Trailing season digit already present ("Psycho-Pass 2") — don't emit "2 S2"
        push(bases[0], {
          role: 'bare_stem',
          label: 'Bare trailing-season-digit stem'
        })
      } else {
        push(`${seasonEpStem} S${seasonNum}`, {
          role: 'bare_stem',
          label: `Bare season stem S${seasonNum}`
        })
      }
    } else {
      push(bases[0], {
        role: 'bare_stem',
        label: 'Bare title stem'
      })
    }
  }

  if (bases[0] && preferredEp) {
    const { pad } = epForms(preferredEp)

    const titleBlob = [
      ...(target.titles || []),
      ...(target.searchQueries || []),
      target.title,
      target.english
    ]
      .filter(Boolean)
      .join(' ')
    // Part-split seasons (… II Part 2): scene groups spell "(Season 2)" — Nyaa
    // keyword "S2" does not match that, so prefer dashed "Season N".
    const hasPartSplit = /\bpart\s*\d+/i.test(titleBlob)
    const partNum = partSplitNumber(titleBlob)
    // Continuous ep seasons (S2E07 vs absolute 20): keep SxxExx + absolute in the
    // Nyaa budget; dual Erai forms yield. Year tag optional (Maou Gakuin has none).
    const continuousAbs =
      altEp != null &&
      preferredEp != null &&
      altEp - preferredEp >= 8

    // 2. Dashed-ep (SubsPlease / Erai / ASW: "Title - 01")
    const colonArcHead = seasonKnown ? colonArcFranchiseHead(target) : ''
    const primaryIsRoman = /\b(?:II|III|IV|V|VI|VII|VIII|IX|X)\b/i.test(String(bases[0] || ''))
    // Part/Cour 2+ on colon-arc titles: Erai uses "New World Cour 2 - 01" /
    // "… Part 2 - 01". Non-arc part-splits (Maou Gakuin / Re:Zero) keep spelled Season N.
    // Brand colons ("Re:Zero") are not franchise:arc — require a multi-token head
    // before the colon on a *single* title (joined blobs false-match across titles).
    const colonArcTitlePool = [
      ...(target.titles || []),
      ...(target.searchQueries || []),
      target.title,
      target.english
    ].filter(Boolean)
    const realColonArc = colonArcTitlePool.some((t) => {
      const s = String(t || '').trim()
      const m = s.match(/^([^?？:：]+?)[?？:：]\s*([A-Za-z(])/)
      if (!m) return false
      const headToks = m[1].trim().split(/\s+/).filter(Boolean)
      if (!headToks.length) return false
      // Brand prefixes: Re:Zero / K:On — single short token before colon
      if (headToks.length === 1 && foldAlnum(headToks[0]).length <= 4) return false
      return headToks.length >= 2 || foldAlnum(headToks[0]).length >= 8
    })
    const partSplitColonArc =
      hasPartSplit &&
      realColonArc &&
      String(epPrimary || '')
        .split(/\s+/)
        .filter(Boolean).length >= 3
    if (
      continuousAbs &&
      hasPartSplit &&
      partNum != null &&
      partNum > 1 &&
      partSplitColonArc &&
      !primaryIsRoman &&
      seasonKnown &&
      epPrimary
    ) {
      push(`${epPrimary} Part ${partNum} - ${pad}`, {
        role: 'preferred_episode',
        label: `Part-split Part ${partNum} dashed · ep ${preferredEp}`,
        episode: preferredEp
      })
      push(`${epPrimary} Cour ${partNum} - ${pad}`, {
        role: 'alt_title',
        label: `Part-split Cour ${partNum} dashed · ep ${preferredEp}`,
        episode: preferredEp
      })
    } else if (continuousAbs && hasPartSplit && seasonKnown && epPrimary && !primaryIsRoman) {
      if (partNum != null && partNum > 1) {
        // Non-colon Part 2+: Erai uses "… Season N Cour/Part M - 01" (Magus Bride),
        // or "… 2nd Season Part 2" (Re:Zero). Prefer JP-particle romaji + Nyaa
        // spacing (mahoutsukai → mahou tsukai).
        // Prefer JP-particle romaji (Re:Zero / Magus Bride) even when the English
        // primary lacks classic function words ("starting life in another").
        const jpPart = findJpParticleDivergent(epPrimary, [
          ...bases,
          ...(target.searchQueries || [])
        ])
        const rawBody = stripSeasonWords(jpPart || epPrimary).body || jpPart || epPrimary
        const partBody = stripYearSearchTag(rawBody) || rawBody
        const spacedRaw =
          bases.find((b) => {
            const body = stripSeasonWords(b).body || b
            return (
              foldAlnum(body) === foldAlnum(partBody) &&
              /\btsukai\b/i.test(body) &&
              /\s/.test(String(body))
            )
          }) || null
        const spaced = spacedRaw
          ? stripYearSearchTag(stripSeasonWords(spacedRaw).body || spacedRaw) || partBody
          : partBody
        const ord = seasonOrdinalLabel(seasonNum)
        // Prefer ordinal only when AL romaji/english display uses it (Re:Zero
        // "2nd Season Part 2") — ignore expand-injected "2nd Season" search stems.
        const displayBlob = [target.title, target.english, target.displayTitle]
          .filter(Boolean)
          .join(' ')
        const preferOrdinal =
          !!ord && /\b\d+(?:st|nd|rd|th)\s+season\b/i.test(displayBlob)
        if (preferOrdinal) {
          push(`${spaced} ${ord} Season Part ${partNum} - ${pad}`, {
            role: 'preferred_episode',
            label: `Part-split ${ord} Season Part ${partNum} dashed · ep ${preferredEp}`,
            episode: preferredEp
          })
          push(`${spaced} ${ord} Season Cour ${partNum} - ${pad}`, {
            role: 'alt_title',
            label: `Part-split ${ord} Season Cour ${partNum} dashed · ep ${preferredEp}`,
            episode: preferredEp
          })
        } else {
          push(`${spaced} Season ${seasonNum} Part ${partNum} - ${pad}`, {
            role: 'preferred_episode',
            label: `Part-split Season ${seasonNum} Part ${partNum} dashed · ep ${preferredEp}`,
            episode: preferredEp
          })
          push(`${spaced} Season ${seasonNum} Cour ${partNum} - ${pad}`, {
            role: 'alt_title',
            label: `Part-split Season ${seasonNum} Cour ${partNum} dashed · ep ${preferredEp}`,
            episode: preferredEp
          })
        }
      } else {
        push(`${epPrimary} Season ${seasonNum} - ${pad}`, {
          role: 'preferred_episode',
          label: `Part-split Season ${seasonNum} dashed · ep ${preferredEp}`,
          episode: preferredEp
        })
      }
    } else if (
      continuousAbs &&
      seasonKnown &&
      epPrimary &&
      colonArcHead &&
      !primaryIsRoman &&
      !hasPartSplit &&
      foldAlnum(colonArcHead) !== foldAlnum(epPrimary) &&
      (/[?？:：]\s*\S/.test(titleBlob) || /\s[-–—]\s*[A-Za-z]/.test(titleBlob)) &&
      String(epPrimary).split(/\s+/).filter(Boolean).length >= 3
    ) {
      // Distinct arc subtitle + continuous abs (Stone Wars / Bear Punch): Erai
      // indexes the arc body ("Punch - 01"); SubsPlease uses franchise S{n}.
      // Bare franchise "… Bear - 01" hits season 1 and must not burn the slot.
      // English AL gloss ("… Golden City") often leads; Erai uses the JP-particle
      // romaji twin ("… Retsujitsu no Ougonkyou") — prefer that for the arc-bare slot.
      const jpArcBare =
        ENGLISHY_TITLE_RE.test(String(epPrimary || ''))
          ? findJpParticleDivergent(epPrimary, [
            ...bases,
            ...(target.searchQueries || [])
          ])
          : null
      const arcBare = (() => {
        if (!jpArcBare) return epPrimary
        const body = stripSeasonWords(jpArcBare).body || jpArcBare
        if (foldAlnum(body) === foldAlnum(colonArcHead)) return epPrimary
        return stripYearSearchTag(body) || body
      })()
      push(`${arcBare} - ${pad}`, {
        role: 'preferred_episode',
        label:
          jpArcBare && foldAlnum(arcBare) !== foldAlnum(epPrimary)
            ? `JP-particle arc-bare dashed · ep ${preferredEp}`
            : `Arc-bare dashed · ep ${preferredEp}`,
        episode: preferredEp
      })
      push(`${colonArcHead} S${seasonNum} - ${pad}`, {
        role: 'alt_title',
        label: `Arc franchise S${seasonNum} dashed · ep ${preferredEp}`,
        episode: preferredEp
      })
    } else if (
      colonArcHead &&
      continuousAbs &&
      !primaryIsRoman &&
      String(colonArcHead).trim().split(/\s+/).filter(Boolean).length >= 2
    ) {
      // Colon-arc continuous sequels: Erai/ASW use franchise head without S2
      // ("Saihate no Paladin - 01"). Single-token heads stay out (too generic).
      push(`${colonArcHead} - ${pad}`, {
        role: 'preferred_episode',
        label: `Colon-arc franchise dashed · ep ${preferredEp}`,
        episode: preferredEp
      })
    } else {
      // Drop premiere year from episode AND-queries (Erai: "Sorairo Utility - 01")
      // English gloss with Hepburn -o vs scene -ou (Daimao vs Daimaou): prefer the
      // JP-particle romaji dashed line. Do not swap Fire Force / FMA / Parasyte.
      const jpDashCand =
        !/\b(?:no|wa|wo|ga|ni|kara)\b/i.test(String(epPrimary || ''))
          ? findJpParticleDivergent(epPrimary, [
            ...bases,
            ...(target.searchQueries || [])
          ])
          : null
      const jpDash = (() => {
        if (!jpDashCand) return null
        const pToks = String(epPrimary || '')
          .trim()
          .split(/\s+/)
          .filter(Boolean)
        const jBody = stripSeasonWords(jpDashCand).body || jpDashCand
        const jToks = String(jBody)
          .trim()
          .split(/\s+/)
          .filter(Boolean)
        const pLast = foldAlnum(pToks[pToks.length - 1] || '')
        const jLast = foldAlnum(jToks[jToks.length - 1] || '')
        if (pLast.length < 4 || jLast.length < 4) return null
        // Trailing loanword: Daimao ↔ Daimaou (AL drops Hepburn u)
        if (jLast === `${pLast}u` || pLast === `${jLast}u`) return jpDashCand
        return null
      })()
      // AL romaji "… 3rd Season" (Re:Zero S3): Erai indexes ordinal, not S3.
      // English may still say "Season 3" — prefer the romaji title's ordinal form.
      const ordTokEarly = seasonKnown ? seasonOrdinalLabel(seasonNum) : ''
      const titleHasOrdinal =
        !!ordTokEarly &&
        /\b\d+(?:st|nd|rd|th)\s+season\b/i.test(
          String(target.title || target.displayTitle || '')
        )
      if (continuousAbs && seasonKnown && titleHasOrdinal && epPrimary && !jpAltEarly) {
        const body = stripSeasonWords(epPrimary).body || epPrimary
        push(`${body} ${ordTokEarly} Season - ${pad}`, {
          role: 'preferred_episode',
          label: `Continuous ordinal ${ordTokEarly} Season dashed · ep ${preferredEp}`,
          episode: preferredEp
        })
        push(`${body} S${seasonNum} - ${pad}`, {
          role: 'alt_title',
          label: `Continuous S${seasonNum} dashed · ep ${preferredEp}`,
          episode: preferredEp
        })
      } else {
        const dashedBase = jpDash || (hasYearSearchTag(bases[0]) ? epPrimary : bases[0])
        push(`${dashedBase} - ${pad}`, {
          role: 'preferred_episode',
          label: jpDash
            ? `Hepburn-ou romaji dashed · ep ${preferredEp}`
            : `Dashed padded episode ${pad}`,
          episode: preferredEp
        })
      }
    }
    // Roman-primary part-split: still need spelled Season N for scene groups
    if (continuousAbs && hasPartSplit && seasonKnown && epPrimary && primaryIsRoman) {
      push(`${epPrimary} Season ${seasonNum} - ${pad}`, {
        role: 'alt_title',
        label: `Part-split Season ${seasonNum} dashed · ep ${preferredEp}`,
        episode: preferredEp
      })
    }

    // Primary Roman II (Date A Live II / Gaikotsu II): SubsPlease needs S{n} dashed early.
    // Skip for Part-split seasons — those prefer spelled "Season N" over S2.
    if (
      seasonKnown &&
      preferredEp &&
      primaryIsRoman &&
      seasonEpStem &&
      !hasPartSplit
    ) {
      push(`${seasonEpStem} S${seasonNum} - ${pad}`, {
        role: 'alt_title',
        label: `Roman-primary S${seasonNum} dashed · ep ${preferredEp}`,
        episode: preferredEp
      })
    }

    // Long-dump + scene nick + romaji (season 1 only): defer SxxExx so both nick and
    // Erai romaji dashed forms fit the Nyaa 4-query budget. Do not treat season-tagged
    // cryptic heads ("maogaku 2nd Season") as nickAndRomaji — that skipped S02Exx.
    const nickAndRomaji =
      !seasonKnown &&
      bases[1] &&
      isCrypticSearchNick(bases[1]) &&
      bases[2] &&
      String(bases[2]).trim().split(/\s+/).filter(Boolean).length >= 4

    // Season-1 short stems with no distinct alt — sequels already use season tags later.
    // Skip when a divergent romaji/alt base needs the 4th budget slot (Viral Hit → kenka…).
    const hasDistinctAltBase = bases.slice(1).some((b) => {
      const pk = foldAlnum(stripSeasonWords(bases[0] || '').body || bases[0] || '')
      const bk = foldAlnum(stripSeasonWords(b).body || b)
      return !!bk && !!pk && bk !== pk && !isCrypticSearchNick(b)
    })
    const floodProne =
      (!seasonKnown && isSequelFloodProneStem(bases[0] || '') && !hasDistinctAltBase) ||
      particleFranchiseFlood

    // English gloss + shared-tail romaji ("Otaku Elf" / "Edomae Elf"): push romaji
    // dashed before S01E01 so Erai/SubsPlease fit the 4-query budget.
    const sharedTailAlt =
      !seasonKnown && !floodProne
        ? findSharedTailDivergentAlt(epPrimary || bases[0] || '', [
            ...bases,
            ...(target.searchQueries || [])
          ])
        : null
    if (sharedTailAlt && preferredEp) {
      const altBody = stripSeasonWords(sharedTailAlt).body || sharedTailAlt
      push(`${altBody} - ${pad}`, {
        role: 'alt_title',
        label: `Shared-tail romaji dashed · ep ${preferredEp}`,
        episode: preferredEp
      })
    }

    // AL "… Bakuen wo" vs Erai "… Bakuen o": when a mid-length wo romaji exists and
    // the primary is a short brand/spin-off stem, push the o dashed form before SxxExx.
    const particleWoRomaji =
      !seasonKnown &&
      !floodProne &&
      !sharedTailAlt &&
      String(epPrimary || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean).length <= 2
        ? [...bases, ...(target.searchQueries || [])].find((b) => {
            if (!/\bwo\b/i.test(String(b))) return false
            if (ENGLISHY_TITLE_RE.test(String(b))) return false
            const n = String(stripSeasonWords(b).body || b)
              .trim()
              .split(/\s+/)
              .filter(Boolean).length
            return n >= 4 && n <= 8
          })
        : null
    if (particleWoRomaji && preferredEp) {
      const oBody = String(stripSeasonWords(particleWoRomaji).body || particleWoRomaji).replace(
        /\bwo\b/gi,
        'o'
      )
      push(`${oBody} - ${pad}`, {
        role: 'alt_title',
        label: `Particle-o Erai dashed · ep ${preferredEp}`,
        episode: preferredEp
      })
    }

    const romanTok = seasonKnown ? INT_TO_ROMAN[seasonNum] : ''
    const ordTok = seasonKnown ? seasonOrdinalLabel(seasonNum) : ''
    const romanBase = romanTok
      ? bases.find((b) => new RegExp(`\\b${romanTok}\\b`, 'i').test(b))
      : null
    const ordBase = bases.find((b) => /\b\d+(?:st|nd|rd|th)\s+season\b/i.test(b))
    const dualEraiSeason = !!(seasonKnown && romanBase && ordBase && !continuousAbs)
    // Continuous abs + xx / digit season marks (no II / "Season N" in the display
    // title): Erai still indexes "2nd Season - ep" — don't burn the slot on SxxExx.
    const displayBlobEarly = [target.title, target.english, target.displayTitle]
      .filter(Boolean)
      .join(' ')
    const continuousOrdPrefer =
      continuousAbs &&
      seasonKnown &&
      !!ordBase &&
      !!ordTok &&
      !/\bseason\s+\d+\b/i.test(displayBlobEarly) &&
      !(romanTok && new RegExp(`\\b${romanTok}\\b`, 'i').test(displayBlobEarly)) &&
      // Only xx / ×× season marks (Kakegurui) — not year-remakes that still need abs
      (/\bxx\b|××/i.test(displayBlobEarly) ||
        bases.some((b) => /(^|\s)xx(\s|$)/i.test(String(stripSeasonWords(b).body || b))))

    // Ultra-generic / short franchise ("Another", "Dr Stone"): group-scoped dashed
    // before S01E01 — bare/dashed alone drown in sequel / "…in Another World" noise.
    if (floodProne) {
      const genericGroups = [
        ...new Set(
          [
            'Erai-raws',
            'HorribleSubs',
            'SubsPlease',
            ...ladder.filter(Boolean)
          ].map((g) => String(g).trim())
        )
      ].slice(0, 2)
      for (const g of genericGroups) {
        push(`${bases[0]} - ${pad} ${g}`, {
          role: 'group_hint',
          label: `Flood-prone group hint “${g}”`,
          episode: preferredEp,
          groupHint: g
        })
      }
    }

    // 3. SxxExx early — English WEB-DL titles often lack " - 02" (need S01E02).
    // When romaji primary + English WEB alt (cheer/for/you…), put SxxExx on the alt
    // so ToonsHub/NanDesuKa "Narenare … S01E03" still fits (keep primary SxxExx otherwise).
    if (epPrimary && sxxSeason > 0 && !nickAndRomaji && !dualEraiSeason && !floodProne && !sharedTailAlt && !particleWoRomaji && !continuousOrdPrefer) {
      const altBody = epAlt
      const enFn =
        /\b(?:the|of|and|a|an|to|for|with|from|into|you|your|how|cheer|love|girl|friend)\b/i
      const altWebSxx =
        !seasonKnown &&
        !!altBody &&
        foldAlnum(altBody) !== foldAlnum(epPrimary) &&
        bases[1] &&
        !isCrypticSearchNick(bases[1]) &&
        !enFn.test(epPrimary) &&
        enFn.test(altBody)
      const sxxStem = altWebSxx ? altBody : epPrimary
      push(`${sxxStem} S${seasonPad}E${pad}`, {
        role: 'season_episode',
        label: `Season-episode search S${seasonPad}E${pad}`,
        episode: preferredEp
      })
    }

    // Continuous Roman II dashed ahead of absolute when an II stem exists and Erai
    // uses "Title II - ep" (Part-split, or non-year continuous). Year-tagged remakes
    // (Urusei 2022) and S2-only pools keep absolute in the 4th slot instead.
    const yearTagged =
      hasYearSearchTag(titleBlob) || bases.some((b) => hasYearSearchTag(b))
    if (
      continuousAbs &&
      romanTok &&
      preferredEp &&
      romanBase &&
      (hasPartSplit || !yearTagged)
    ) {
      if (hasPartSplit) {
        const englishy =
          /\b(?:the|of|and|a|an|to|for|with|from|into|history|strongest|reincarnates|descendants|misfit|academy|demon|king)\b/i
        const romanPick =
          bases.find((b) => {
            const body = stripSeasonWords(b).body || b
            const toks = String(body).trim().split(/\s+/).filter(Boolean)
            return toks.length >= 3 && !englishy.test(body)
          }) ||
          bases.find((b) => {
            const body = stripSeasonWords(b).body || b
            return String(body).trim().split(/\s+/).filter(Boolean).length >= 3
          })
        if (romanPick) {
          const body = stripSeasonWords(romanPick).body || romanPick
          push(`${body} ${romanTok} - ${pad}`, {
            role: 'alt_title',
            label: `Part-split Roman ${romanTok} dashed · ep ${preferredEp}`,
            episode: preferredEp
          })
        }
      } else if (epPrimary) {
        // Erai "Vinland Saga Season 2 - 15" vs "Mushoku… II - 12": prefer spelled
        // Season N when the AL *display* title uses it (ignore injected II search stems).
        // English primary + JP romaji: Erai indexes the romaji line (Fumetsu… Season 2).
        const displayBlob = [target.title, target.english, target.displayTitle]
          .filter(Boolean)
          .join(' ')
        const spelledSeason = /\bseason\s+\d+\b/i.test(displayBlob)
        const romanInTitle = romanTok
          ? new RegExp(`\\b${romanTok}\\b`, 'i').test(displayBlob)
          : false
        const jpAlt = isEnglishyGloss(epPrimary)
          ? findJpParticleDivergent(epPrimary, [...bases, ...(target.searchQueries || [])])
          : null
        // Single-token scene romaji (jigokuraku) when English gloss leads — Erai indexes
        // the romaji Season N / S{n} line; do not burn continuous slots on English-only forms.
        const crypticRomajiAlt =
          !jpAlt && isEnglishyGloss(epPrimary)
            ? findCrypticRomajiAlt(epPrimary, [...bases, ...(target.searchQueries || [])])
            : null
        const dAlt = jpAlt || crypticRomajiAlt || null
        if (dAlt) {
          const dBody = stripSeasonWords(dAlt).body || dAlt
          push(`${dBody} Season ${seasonNum} - ${pad}`, {
            role: 'alt_title',
            label: `Continuous divergent Season ${seasonNum} dashed · ep ${preferredEp}`,
            episode: preferredEp
          })
          // SubsPlease indexes "S2"; Erai indexes "Season 2" — need both when continuous.
          push(`${dBody} S${seasonNum} - ${pad}`, {
            role: 'alt_title',
            label: `Continuous divergent S${seasonNum} dashed · ep ${preferredEp}`,
            episode: preferredEp
          })
        } else if (spelledSeason && !romanInTitle) {
          push(`${epPrimary} Season ${seasonNum} - ${pad}`, {
            role: 'alt_title',
            label: `Continuous Season ${seasonNum} dashed · ep ${preferredEp}`,
            episode: preferredEp
          })
        } else if (continuousOrdPrefer) {
          // xx / trail-digit season marks: Erai "Title 2nd Season - ep"
          push(`${epPrimary} ${ordTok} Season - ${pad}`, {
            role: 'alt_title',
            label: `Continuous ordinal ${ordTok} Season dashed · ep ${preferredEp}`,
            episode: preferredEp
          })
          // Scene/BD groups tag "XX" literally (Mizore/Nauti "Kakegurui XX - 01")
          push(`${epPrimary} xx - ${pad}`, {
            role: 'alt_title',
            label: `Continuous xx season mark dashed · ep ${preferredEp}`,
            episode: preferredEp
          })
        } else {
          push(`${epPrimary} ${romanTok} - ${pad}`, {
            role: 'alt_title',
            label: `Continuous Roman ${romanTok} dashed · ep ${preferredEp}`,
            episode: preferredEp
          })
        }
      }
    }

    // 3b. Divergent alt stem before absolute when both compete for Nyaa's 4th slot.
    // Season >1: emit Roman and/or ordinal dashed (Erai II vs "2nd Season"); else SN / bare alt.
    if (dualEraiSeason) {
      const primaryBodyKey = foldAlnum(seasonEpStem)
      const romanPick =
        (romanTok &&
          bases.find(
            (b) =>
              new RegExp(`\\b${romanTok}\\b`, 'i').test(b) &&
              foldAlnum(stripSeasonWords(b).body || b) === primaryBodyKey
          )) ||
        romanBase
      const ordPick =
        bases.find(
          (b) =>
            /\b\d+(?:st|nd|rd|th)\s+season\b/i.test(b) &&
            foldAlnum(stripSeasonWords(b).body || b) === primaryBodyKey
        ) ||
        bases.find((b) => /\b\d+(?:st|nd|rd|th)\s+season\b/i.test(b)) ||
        ordBase
      const divergent =
        findJpParticleDivergent(seasonEpStem, [
          ...bases,
          ...(target.searchQueries || [])
        ]) ||
        bases.find((b) => {
          const k = foldAlnum(stripSeasonWords(b).body || b)
          if (!k || k === primaryBodyKey) return false
          // Skip truncated english heads of the primary ("girlfriend" ⊂ "girlfriendgirlfriend")
          if (primaryBodyKey.startsWith(k) || k.startsWith(primaryBodyKey)) return false
          if (ROMANCE_GLOSS_RE.test(stripSeasonWords(b).body || b)) return false
          return true
        }) ||
        bases.find((b) => foldAlnum(stripSeasonWords(b).body || b) !== primaryBodyKey)
      // xx / long English-subtitle siblings are not real body divergences — keep
      // same-body Roman + ordinal (Erai "Kakegurui 2nd Season").
      const weakDivergent =
        !!divergent &&
        (/\bxx\b/i.test(String(divergent)) ||
          (() => {
            const raw = String(stripSeasonWords(divergent).body || divergent).trim()
            const k = foldAlnum(raw)
            // "kakegurui compulsive gambler" ⊃ "kakegurui"
            if (k.startsWith(primaryBodyKey) && k.length > primaryBodyKey.length + 6) return true
            return (
              /^.+\s+[2-9]\d?$/.test(raw) &&
              k.startsWith(primaryBodyKey) &&
              k.length > primaryBodyKey.length + 3
            )
          })())
      // When english/romaji bodies diverge: same-body Roman (Erai II) + divergent ordinal/SN
      // so Gaikotsu keeps II and Kanojo mo Kanojo still searches romaji Season 2.
      if (divergent && !weakDivergent) {
        const primaryIsRomaji = !ENGLISHY_TITLE_RE.test(String(seasonEpStem || ''))
        const dBody = stripSeasonWords(divergent).body || divergent
        if (primaryIsRomaji && romanPick && romanTok) {
          const body = stripSeasonWords(romanPick).body || romanPick
          push(`${body} ${romanTok} - ${pad}`, {
            role: 'alt_title',
            label: `Alt stem Roman ${romanTok} dashed · ep ${preferredEp}`,
            episode: preferredEp
          })
          // Erai often indexes "Season 2" (not "2nd Season") on the other-language line.
          push(`${dBody} Season ${seasonNum} - ${pad}`, {
            role: 'alt_title',
            label: `Divergent Season ${seasonNum} dashed · ep ${preferredEp}`,
            episode: preferredEp
          })
        } else {
          // English primary: Erai uses romaji "Title Season N" — don't burn the 4th
          // slot on same-body English "2nd Season" / "Season N".
          push(`${dBody} Season ${seasonNum} - ${pad}`, {
            role: 'alt_title',
            label: `Divergent Season ${seasonNum} dashed · ep ${preferredEp}`,
            episode: preferredEp
          })
        }
      } else {
        if (romanPick && romanTok) {
          const body = stripSeasonWords(romanPick).body || romanPick
          push(`${body} ${romanTok} - ${pad}`, {
            role: 'alt_title',
            label: `Alt stem Roman ${romanTok} dashed · ep ${preferredEp}`,
            episode: preferredEp
          })
        }
        if (ordPick && ordTok) {
          const body = stripSeasonWords(ordPick).body || ordPick
          push(`${body} ${ordTok} Season - ${pad}`, {
            role: 'alt_title',
            label: `Alt stem ordinal dashed · ep ${preferredEp}`,
            episode: preferredEp
          })
        }
      }
    } else if (seasonKnown && (romanBase || ordBase) && altEp == null) {
      // English primary + JP romaji alt: prefer Erai "romaji Season N" over same-body II/ordinal
      const jpAlt = ENGLISHY_TITLE_RE.test(String(seasonEpStem || ''))
        ? findJpParticleDivergent(seasonEpStem, [...bases, ...(target.searchQueries || [])])
        : null
      if (jpAlt) {
        const dBody = stripSeasonWords(jpAlt).body || jpAlt
        push(`${dBody} Season ${seasonNum} - ${pad}`, {
          role: 'alt_title',
          label: `Divergent Season ${seasonNum} dashed · ep ${preferredEp}`,
          episode: preferredEp
        })
      } else if (romanBase && romanTok) {
        const body = stripSeasonWords(romanBase).body || romanBase
        push(`${body} ${romanTok} - ${pad}`, {
          role: 'alt_title',
          label: `Alt stem Roman ${romanTok} dashed · ep ${preferredEp}`,
          episode: preferredEp
        })
      } else if (ordBase && ordTok) {
        const body = stripSeasonWords(ordBase).body || ordBase
        push(`${body} ${ordTok} Season - ${pad}`, {
          role: 'alt_title',
          label: `Alt stem ordinal dashed · ep ${preferredEp}`,
          episode: preferredEp
        })
      }
    } else if (bases[1] && !(seasonKnown && altEp != null)) {
      // Particle wo/o dual: Erai uses "o", SubsPlease/ASW keep AL "wo". Prefer both
      // dashed forms over a cryptic nick burning the 3rd/4th Nyaa slots.
      let specialAltFilled = false
      const particleRomaji = !seasonKnown
        ? bases.find((b) => {
            if (!/\bwo\b/i.test(b)) return false
            const n = String(stripSeasonWords(b).body || b)
              .trim()
              .split(/\s+/)
              .filter(Boolean).length
            // Short/mid romaji (Sasakoi); skip long dumps (Madome keeps scene nick)
            return n >= 4 && n <= 7
          })
        : null
      const nickKeyEarly = foldAlnum(bases[1] || '')
      const particleNickInDump =
        !!particleRomaji &&
        nickKeyEarly.length >= 6 &&
        foldAlnum(particleRomaji).includes(nickKeyEarly)
      if (
        particleRomaji &&
        bases[1] &&
        isCrypticSearchNick(bases[1]) &&
        !particleNickInDump
      ) {
        push(`${particleRomaji} - ${pad}`, {
          role: 'alt_title',
          label: `Particle-wo dashed · ep ${preferredEp}`,
          episode: preferredEp
        })
        push(`${String(particleRomaji).replace(/\bwo\b/gi, 'o')} - ${pad}`, {
          role: 'alt_title',
          label: `Particle-o dashed · ep ${preferredEp}`,
          episode: preferredEp
        })
        specialAltFilled = true
      } else if (nickAndRomaji) {
        const primaryToks = String(seasonEpStem || '')
          .trim()
          .split(/\s+/)
          .filter(Boolean).length
        const longRomaji =
          primaryToks >= 8
            ? bases.find((b, i) => {
                if (i === 0 || isCrypticSearchNick(b)) return false
                if (ROMANCE_GLOSS_RE.test(stripSeasonWords(b).body || b)) return false
                const body = stripSeasonWords(b).body || b
                const toks = String(body).trim().split(/\s+/).filter(Boolean)
                if (toks.length < 8) return false
                // JP-particle / tensei dumps Erai indexes — not PT "no mundo" / English blurbs
                return JP_PARTICLE_DUMP_RE.test(body)
              })
            : null
        // Scene nicks Erai indexes ("Iseleve - 01"): prefer nick unless the nick is
        // only a crumb of the romaji dump (jukishi ⊂ juukishi → keep long romaji).
        // When nick wins, leave specialAltFilled false so bases[2] romaji can fill
        // (eiyuuou nick + mid dump).
        const nickKey = foldAlnum(bases[1] || '')
        const nickInRomaji =
          !!longRomaji &&
          nickKey.length >= 6 &&
          foldAlnum(longRomaji).includes(nickKey)
        const nickIsCrumb = !!longRomaji && isNearCrumbOfDump(nickKey, longRomaji)
        if (longRomaji && !nickInRomaji && nickIsCrumb) {
          push(`${longRomaji} - ${pad}`, {
            role: 'alt_title',
            label: `Long romaji dashed · ep ${preferredEp}`,
            episode: preferredEp
          })
          specialAltFilled = true
        } else {
          push(`${bases[1]} - ${pad}`, {
            role: 'alt_title',
            label: `Scene-nick dashed · ep ${preferredEp}`,
            episode: preferredEp
          })
        }
      } else {
      // Skip alt that is only a prefix head of the primary ("viral hit" ⊂ "viral hit how to fight")
      // when a divergent body exists (kenka dokugaku).
      const primaryBody = stripSeasonWords(bases[0]).body || bases[0]
      const primaryKey = foldAlnum(primaryBody)
      const primaryToks = String(primaryBody)
        .toLowerCase()
        .split(/\s+/)
        .filter((t, i) => i > 0 && t.length >= 5 && !/^(?:the|and|for|with|from|into|that|this)$/i.test(t))
      // Prefer romaji alt sharing a mid-token with English primary
      // ("sailor" → "akebi chan no sailor fuku" over "serafuku" / alternate English).
      // Do not treat English "to" as the JP particle "to" (Rent-a-Girlfriend →
      // "I'd like to borrow…" false shared-alt over "Kanojo Okarishimasu").
      // Do not pick English+romaji dumps that merely extend the primary
      // ("demon slayer kimetsu no yaiba" over bare "kimetsu no yaiba").
      const sharedAlt = primaryToks.length
        ? bases.find((b, i) => {
            if (i === 0) return false
            const body = stripSeasonWords(b).body || b
            if (isNearSpellingVariant(primaryBody, body)) return false
            // Alternate English blurbs are not the Erai romaji twin
            if (
              ENGLISHY_TITLE_RE.test(String(primaryBody || '')) &&
              ENGLISHY_TITLE_RE.test(String(body || ''))
            ) {
              return false
            }
            const bk = foldAlnum(body)
            if (bk.startsWith(primaryKey) && bk.length > primaryKey.length + 3) return false
            // Primary already contained in a longer dump ("… kimetsu no yaiba")
            if (primaryKey.length >= 8 && bk.includes(primaryKey) && bk !== primaryKey) return false
            if (!primaryToks.some((t) => bk.includes(foldAlnum(t)))) return false
            return /\b(?:chan|kun|san|sama|no|wa|wo|ga|ni)\b/i.test(body)
          })
        : null
      let altIdx = 1
      while (!sharedAlt && altIdx < bases.length) {
        const altBody = stripSeasonWords(bases[altIdx]).body || bases[altIdx]
        const altKey = foldAlnum(altBody)
        if (
          altKey &&
          !isNearSpellingVariant(primaryBody, altBody) &&
          !(primaryKey.startsWith(altKey) && primaryKey.length > altKey.length + 3) &&
          !(altKey.startsWith(primaryKey) && altKey.length > primaryKey.length + 3)
        ) {
          break
        }
        // spelling twin or prefix head — try next base
        altIdx++
      }
      const altBase = sharedAlt || bases[altIdx] || bases[1]
      if (seasonKnown) {
        const altBody = stripSeasonWords(altBase).body || altBase
        push(`${altBody} S${seasonNum} - ${pad}`, {
          role: 'alt_title',
          label: `Alt stem S${seasonNum} dashed · ep ${preferredEp}`,
          episode: preferredEp
        })
      } else {
        push(`${altBase} - ${pad}`, {
          role: 'alt_title',
          label: `Alt stem dashed · ep ${preferredEp}`,
          episode: preferredEp
        })
      }
      }

      // 3b2. Second alt (spaced romaji) when scene nick took bases[1] and special
      // paths did not already consume the dual-alt budget.
      if (nickAndRomaji && !specialAltFilled && bases[2]) {
        push(`${bases[2]} - ${pad}`, {
          role: 'alt_title',
          label: `Romaji alt dashed · ep ${preferredEp}`,
          episode: preferredEp
        })
      }
    }

    // 3c. Absolute dashed (continuous ep: "Title (2022) - 46") — after alt when present
    // Skip when xx/ordinal already claim the budget (Kakegurui abs 13 is a mapping
    // artifact; releases use seasonal / XX numbering).
    if (altEp != null && seasonEpStem && !continuousOrdPrefer) {
      const { pad: absPad } = epForms(altEp)
      push(`${seasonEpStem} - ${absPad}`, {
        role: 'alt_episode',
        label: `Absolute dashed episode ${altEp}`,
        episode: altEp
      })
    }

    // 4. Roman II bare as broad fill when no alt body
    if (!bases[1] && seasonKnown && seasonEpStem) {
      const roman = INT_TO_ROMAN[seasonNum]
      if (roman) {
        push(`${seasonEpStem} ${roman}`, {
          role: 'bare_stem',
          label: `Bare season stem ${roman}`
        })
      }
    }

    // 5. Second bare stem if budget remains (broad RSS fill)
    if (bareStem && bases[1] && !seasonKnown) {
      push(bases[1], {
        role: 'bare_stem',
        label: 'Bare alt stem'
      })
    }

    // 6. Plain padded
    push(`${bases[0]} ${pad}`, {
      role: 'preferred_episode',
      label: `Padded episode ${pad}`,
      episode: preferredEp
    })

    // 7. Group / resolution hints last (AND-heavy; often miss groups)
    for (const g of ladder.slice(0, 2)) {
      push(`${bases[0]} - ${pad} ${g}`, {
        role: 'group_hint',
        label: `Group hint “${g}”`,
        episode: preferredEp,
        groupHint: g
      })
    }
    if (!ladder.length && group) {
      push(`${bases[0]} ${pad} ${group}`, {
        role: 'group_hint',
        label: `Nyaa hint for “${group}”`,
        episode: preferredEp,
        groupHint: group
      })
    } else if (!ladder.length && !group && res) {
      push(`${bases[0]} ${pad} ${res}`, {
        role: 'preferred_episode',
        label: `Broad search with resolution hint ${res}`,
        episode: preferredEp
      })
    }
  }

  // Absolute / alt episode — unseasoned stem when not already pushed above
  if (altEp != null) {
    const { pad } = epForms(altEp)
    const absStem = (altSeasonEpStem || seasonEpStem || bases[0] || '').trim()
    if (absStem) {
      push(`${absStem} - ${pad}`, {
        role: 'alt_episode',
        label: `Fallback dashed absolute episode ${altEp}`,
        episode: altEp
      })
    }
  }

  if (bases[0] && preferredEp) {
    const { bare, pad } = epForms(preferredEp)
    if (bare !== pad) {
      push(`${bases[0]} ${bare}`, {
        role: 'preferred_episode',
        label: `Bare episode fallback ${bare}`,
        episode: preferredEp
      })
    }
  }

  // Deferred Roman II bare when we already used an alt stem for dashed queries
  if (bareStem && seasonKnown && seasonEpStem && bases[1]) {
    const roman = INT_TO_ROMAN[seasonNum]
    if (roman) {
      push(`${seasonEpStem} ${roman}`, {
        role: 'bare_stem',
        label: `Bare season stem ${roman}`
      })
    }
  }

  if (seasonEpStem && altEp != null && sxxSeason > 0) {
    const { pad } = epForms(altEp)
    push(`${seasonEpStem} S${seasonPad}E${pad}`, {
      role: 'alt_episode',
      label: `Fallback SxxExx for alternate episode ${altEp}`,
      episode: altEp
    })
  }

  return out.slice(0, maxQueries)
}
