/**
 * Wide-coverage Nyaa query waves at low rule cost (baseline createTitles shape).
 *
 * Cheap wave: 2–3 queries from the leading title(s).
 * Expand wave: more AL synonyms × episode forms — only when cheap finds nothing acceptable.
 */
import { isLatinSearchable, stripSeasonWords, foldAlnum, isCrypticSearchNick, INT_TO_ROMAN, seasonOrdinalLabel } from './titleNormalize.js'
import { allowedSearchEpisodes, preferredSearchEpisode } from './episodeMapping.js'
import { groupLadder } from './filters.js'

/**
 * @typedef {{ q: string, role: string, label?: string, episode?: number, groupHint?: string, wave?: 'cheap'|'expand' }} SimpleQuerySpec
 */

function isFloodProneStem (q) {
  const body = String(stripSeasonWords(String(q || '').trim()).body || q || '').trim()
  const toks = body.split(/\s+/).filter(Boolean)
  const k = foldAlnum(body)
  if (toks.length === 1) {
    return /^(?:another|angel|devil|hell|eden|ghost|chaos|destiny|freedom|legend|miracle|phantom|shadow|spirit|storm|wonder|blood|future|forever)$/i.test(k)
  }
  if (toks.length !== 2) return false
  if (k.length < 6 || k.length > 12) return false
  return toks[0].replace(/\./g, '').length <= 3
}

/**
 * Baseline-style title bag: AL/mapping strings + light punctuation + Season↔S{n}.
 * @param {string[]} rawTitles
 * @returns {string[]}
 */
export function createSimpleTitles (rawTitles) {
  const grouped = [
    ...new Set(
      (rawTitles || [])
        .map((t) => String(t || '').trim())
        .filter((name) => name.length > 3 && isLatinSearchable(name))
    )
  ]
  /** @type {string[]} */
  const titles = []
  /** @param {string} title */
  const appendTitle = (title) => {
    titles.push(title)
    const match1 = title.match(/(\d)(?:nd|rd|th) Season/i)
    const match2 = title.match(/Season (\d)/i)
    if (match2) titles.push(title.replace(/Season \d/i, `S${match2[1]}`))
    else if (match1) titles.push(title.replace(/(\d)(?:nd|rd|th) Season/i, `S${match1[1]}`))
  }
  for (const title of grouped) {
    const variants = new Set([
      title,
      title.replaceAll('-', ' '),
      title.replaceAll("'", ''),
      title.replaceAll('"', ''),
      title.replaceAll('-', ' ').replaceAll("'", '').replaceAll('"', '')
    ])
    for (const v of variants) appendTitle(v)
  }
  // Dedupe by fold; keep first (source order / priority)
  /** @type {string[]} */
  const out = []
  const seen = new Set()
  for (const t of titles) {
    const k = foldAlnum(t)
    if (!k || seen.has(k)) continue
    seen.add(k)
    out.push(t)
  }
  return out
}

/**
 * Prefer readable multi-word / solid stems; demote cryptic nicks for leading slots.
 * @param {string[]} titles
 * @returns {string[]}
 */
function orderTitlesForSearch (titles) {
  return [...titles].sort((a, b) => {
    const ca = isCrypticSearchNick(a) ? 1 : 0
    const cb = isCrypticSearchNick(b) ? 1 : 0
    if (ca !== cb) return ca - cb
    const ta = String(a).trim().split(/\s+/).filter(Boolean).length
    const tb = String(b).trim().split(/\s+/).filter(Boolean).length
    // Prefer 2–6 token scene titles over ultra-long dumps for cheap wave lead
    const band = (n) => (n >= 2 && n <= 6 ? 0 : n === 1 ? 1 : 2)
    return band(ta) - band(tb) || foldAlnum(b).length - foldAlnum(a).length
  })
}

/**
 * @param {import('./types.js').GrabTarget} target
 * @returns {string[]}
 */
function titlePool (target) {
  const raw = [
    ...(target.searchQueries || []),
    ...(target.titles || []),
    target.title,
    target.english,
    target.displayTitle
  ].filter(Boolean)
  return orderTitlesForSearch(createSimpleTitles(raw))
}

/**
 * @param {string} stem
 * @param {number} seasonNum
 * @param {boolean} seasonKnown
 */
function seasonStem (stem, seasonNum, seasonKnown) {
  const body = String(stripSeasonWords(stem).body || stem).trim()
  if (!body) return ''
  if (!seasonKnown) return body
  // Keep stems that already carry a season marker
  if (/\bS\d{1,2}\b/i.test(stem) || /\b(?:II|III|IV|V)\b/.test(stem) || /\b\d+(?:st|nd|rd|th)\s+Season\b/i.test(stem) || /\bSeason\s+\d+\b/i.test(stem)) {
    return String(stem).trim()
  }
  return `${body} S${seasonNum}`
}

/**
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} settings
 * @param {{ maxQueries?: number }} [opts]
 * @returns {SimpleQuerySpec[]}
 */
export function buildCheapSearchQueries (target, settings, opts = {}) {
  const maxQueries = Math.max(1, Math.min(Number(opts.maxQueries) || 3, 4))
  const titles = titlePool(target)
  if (!titles.length) return []

  const preferredEp = preferredSearchEpisode(target)
  const seasonNum = Number(target.seasonHint)
  const seasonKnown = Number.isFinite(seasonNum) && seasonNum > 1
  const sxxSeason = Number.isFinite(seasonNum) && seasonNum > 0 ? seasonNum : 1
  const pad = preferredEp != null ? String(preferredEp).padStart(2, '0') : '01'
  const seasonPad = String(sxxSeason).padStart(2, '0')
  const ladder = groupLadder(target, settings).filter(Boolean)
  const primary = titles[0]
  const alt = titles.find((t) => foldAlnum(t) !== foldAlnum(primary)) || null
  const stem0 = seasonStem(primary, seasonNum, seasonKnown)
  const stem1 = alt ? seasonStem(alt, seasonNum, seasonKnown) : ''

  /** @type {SimpleQuerySpec[]} */
  const out = []
  const seen = new Set()
  /** @param {string} q @param {Omit<SimpleQuerySpec, 'q'|'wave'>} meta */
  const push = (q, meta) => {
    const s = String(q || '').trim()
    if (!s) return
    const k = s.toLowerCase()
    if (seen.has(k)) return
    seen.add(k)
    out.push({ q: s, wave: 'cheap', ...meta })
  }

  const flood = isFloodProneStem(stem0)
  if (flood && ladder[0] && preferredEp != null) {
    push(`${stem0} - ${pad} ${ladder[0]}`, {
      role: 'group_hint',
      label: 'Cheap flood-prone group hint',
      episode: preferredEp,
      groupHint: ladder[0]
    })
    push(`${stem0} - ${pad}`, {
      role: 'preferred_episode',
      label: 'Cheap dashed episode',
      episode: preferredEp
    })
  } else {
    push(stem0, { role: 'bare_stem', label: 'Cheap bare stem' })
    if (preferredEp != null) {
      push(`${stem0} - ${pad}`, {
        role: 'preferred_episode',
        label: 'Cheap dashed episode',
        episode: preferredEp
      })
    }
  }
  // Second title dashed — often the Erai romaji twin
  if (stem1 && preferredEp != null && out.length < maxQueries) {
    push(`${stem1} - ${pad}`, {
      role: 'alt_title',
      label: 'Cheap alt dashed',
      episode: preferredEp
    })
  } else if (preferredEp != null && out.length < maxQueries) {
    push(`${stem0} S${seasonPad}E${pad}`, {
      role: 'season_episode',
      label: 'Cheap SxxExx',
      episode: preferredEp
    })
  }

  return out.slice(0, maxQueries)
}

/**
 * Broader synonym × form fan-out. Call only after cheap wave fails acceptance.
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} settings
 * @param {{ maxQueries?: number, excludeQs?: string[] }} [opts]
 * @returns {SimpleQuerySpec[]}
 */
export function buildExpandSearchQueries (target, settings, opts = {}) {
  const maxQueries = Math.max(1, Math.min(Number(opts.maxQueries) || 10, 14))
  const exclude = new Set((opts.excludeQs || []).map((q) => String(q).trim().toLowerCase()))
  const titles = titlePool(target)
  if (!titles.length) return []

  const preferredEp = preferredSearchEpisode(target)
  const allowed = allowedSearchEpisodes(target)
  const altEp = allowed.find((n) => n !== preferredEp)
  const seasonNum = Number(target.seasonHint)
  const seasonKnown = Number.isFinite(seasonNum) && seasonNum > 1
  const sxxSeason = Number.isFinite(seasonNum) && seasonNum > 0 ? seasonNum : 1
  const pad = preferredEp != null ? String(preferredEp).padStart(2, '0') : '01'
  const seasonPad = String(sxxSeason).padStart(2, '0')
  const roman = seasonKnown ? INT_TO_ROMAN[seasonNum] : ''
  const ord = seasonKnown ? seasonOrdinalLabel(seasonNum) : ''
  const ladder = groupLadder(target, settings).filter(Boolean)

  /** @type {SimpleQuerySpec[]} */
  const out = []
  const seen = new Set(exclude)
  /** @param {string} q @param {Omit<SimpleQuerySpec, 'q'|'wave'>} meta */
  const push = (q, meta) => {
    const s = String(q || '').trim()
    if (!s) return
    const k = s.toLowerCase()
    if (seen.has(k)) return
    seen.add(k)
    out.push({ q: s, wave: 'expand', ...meta })
  }

  // Cap how many title bodies we fan out (coverage without unbounded spam)
  const bodies = titles.slice(0, 8)
  for (const raw of bodies) {
    if (out.length >= maxQueries) break
    const body = String(stripSeasonWords(raw).body || raw).trim()
    if (!body || foldAlnum(body).length < 4) continue
    const tagged = seasonStem(raw, seasonNum, seasonKnown)

    if (preferredEp != null) {
      push(`${tagged} - ${pad}`, {
        role: 'preferred_episode',
        label: 'Expand dashed',
        episode: preferredEp
      })
      push(`${body} S${seasonPad}E${pad}`, {
        role: 'season_episode',
        label: 'Expand SxxExx',
        episode: preferredEp
      })
      if (seasonKnown) {
        push(`${body} Season ${seasonNum} - ${pad}`, {
          role: 'alt_title',
          label: 'Expand Season N dashed',
          episode: preferredEp
        })
        if (roman) {
          push(`${body} ${roman} - ${pad}`, {
            role: 'alt_title',
            label: 'Expand Roman dashed',
            episode: preferredEp
          })
        }
        if (ord) {
          push(`${body} ${ord} Season - ${pad}`, {
            role: 'alt_title',
            label: 'Expand ordinal dashed',
            episode: preferredEp
          })
        }
      }
    }
  }

  if (preferredEp != null && altEp != null && bodies[0]) {
    const body = String(stripSeasonWords(bodies[0]).body || bodies[0]).trim()
    const absPad = String(altEp).padStart(2, '0')
    push(`${body} - ${absPad}`, {
      role: 'alt_episode',
      label: 'Expand absolute dashed',
      episode: altEp
    })
  }

  // Flood-prone: one more group hint on expand
  if (bodies[0] && preferredEp != null && ladder[0]) {
    const stem0 = seasonStem(bodies[0], seasonNum, seasonKnown)
    if (isFloodProneStem(stem0)) {
      push(`${stem0} - ${pad} ${ladder[0]}`, {
        role: 'group_hint',
        label: 'Expand flood group hint',
        episode: preferredEp,
        groupHint: ladder[0]
      })
    }
  }

  return out.slice(0, maxQueries)
}
