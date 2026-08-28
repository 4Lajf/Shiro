/**
 * Conservative, evidence-only verifier for seasonal-search benchmarks.
 *
 * This deliberately does not call `resolveReleaseToTarget`: the benchmark needs an
 * independent check on rows that the resolver already accepted. Its vocabulary is smaller
 * than production's on purpose. A row without enough literal evidence is `ambiguous`, never
 * promoted to a confirmed match merely because it looks plausible.
 */
import {
  foldAlnum,
  partSplitNumber,
  releaseEpisodeSpan,
  releaseSeasonSpan,
  seasonTokenFromReleaseTitle,
  stripReleaseNoise,
  stripSeasonWords
} from './titleNormalize.js'
import { allowedSearchEpisodes } from './episodeMapping.js'

export const BENCHMARK_VERIFIER_VERSION = 'strict-title-v2'

const GENERIC_TITLE_WORDS = new Set([
  'a', 'an', 'the', 'anime', 'animation', 'episode', 'episodes', 'film', 'movie',
  'ova', 'oad', 'ona', 'part', 'season', 'series', 'special', 'specials', 'tv'
])

function titleWords (title) {
  return String(title || '')
    .toLocaleLowerCase('en-US')
    .match(/[\p{L}\p{N}]+/gu)?.filter((word) => !GENERIC_TITLE_WORDS.has(word)) || []
}

/** A literal alias is strong enough to be identity evidence, not merely a search stem. */
function isStrongAlias (title) {
  const key = foldAlnum(title)
  const words = titleWords(title)
  const informative = words.filter((word) => /[\p{L}]/u.test(word) && word.length >= 3)
  return key.length >= 12 || (key.length >= 8 && informative.length >= 2)
}

function targetAliases (target) {
  const raw = Array.isArray(target?.rawSearchTitles) && target.rawSearchTitles.length
    ? target.rawSearchTitles
    : target?.titles || []
  const seen = new Set()
  const out = []
  for (const value of raw) {
    const title = String(value || '').trim()
    const key = foldAlnum(title)
    if (!key || seen.has(key)) continue
    seen.add(key)
    const body = stripSeasonWords(title).body || title
    const bodyKey = foldAlnum(body)
    out.push({ title, key, body, bodyKey, strong: isStrongAlias(title), bodyStrong: isStrongAlias(body) })
  }
  return out
}

/**
 * Reduce a release headline to the part that identifies the work. This intentionally leaves
 * ordinary title words intact: a sibling subtitle such as "Side Story" must make the identity
 * differ from its parent series rather than being discarded as release noise.
 */
function releaseIdentityKey (releaseTitle) {
  const headline = stripReleaseNoise(releaseTitle)
    .replace(/\bS\d{1,2}(?:E\d{1,3})?\b/gi, ' ')
    .replace(/\b(?:seasons?|saison|stagione|temporada|staffel)\s*\d{1,2}\b/gi, ' ')
    .replace(/\b\d{1,2}(?:st|nd|rd|th)\s+season\b/gi, ' ')
    .replace(/\b(?:EP?|Episode)\.?\s*\d{1,3}\b/gi, ' ')
    .replace(/\b\d{1,2}x\d{1,3}\b/gi, ' ')
    .replace(/\s[-–—]\s*\d{1,3}(?:v\d+)?\b/gi, ' ')
    .replace(/\b(?:batch|complete(?:\s+(?:series|collection))?|all\s+episodes?)\b/gi, ' ')
  return foldAlnum(headline)
}

function aliasDeclaresSeason (alias, season) {
  const text = String(alias || '')
  const n = Number(season)
  if (!Number.isFinite(n) || n < 1) return false
  return new RegExp(
    `\\b(?:S0*${n}(?:E\\d{1,3})?|Season\\s*0*${n}|0*${n}(?:st|nd|rd|th)\\s+Season)\\b`,
    'i'
  ).test(text)
}

function titleEvidence (releaseTitle, target) {
  const aliases = targetAliases(target)
  const identityKey = releaseIdentityKey(releaseTitle)
  for (const alias of aliases) {
    if (!alias.strong) continue
    // A raw title occurring as a prefix of a longer headline is only a search match.
    // Exact work identity is required here; otherwise `Franchise: Side Story` certifies
    // itself through a generic `Franchise` synonym.
    if (identityKey === alias.key) {
      return { kind: 'literal_alias', alias: alias.title }
    }
  }

  const wantSeason = Number(target?.seasonHint)
  const statedSeason = seasonTokenFromReleaseTitle(releaseTitle)
  if (Number.isFinite(wantSeason) && wantSeason > 0 && statedSeason === wantSeason) {
    for (const alias of aliases) {
      if (!alias.bodyStrong || alias.bodyKey === alias.key) continue
      // `Example Saga: Side Story S02E01` contains its parent's base and correct season,
      // but its identity is not `Example Saga`. Containment is search evidence; exact
      // residual identity is verification evidence.
      if (identityKey === alias.bodyKey) {
        return { kind: 'literal_base_plus_season', alias: alias.body }
      }
    }
  }
  return null
}

/** A separately named sibling in a release is affirmative evidence against this target. */
function siblingEvidence (releaseTitle, target) {
  const related = Array.isArray(target?.relatedTitles) ? target.relatedTitles : []
  if (!related.length) return null
  const forms = [foldAlnum(releaseTitle), foldAlnum(stripReleaseNoise(releaseTitle))].filter(Boolean)
  const targetKeys = targetAliases(target).flatMap((alias) => [alias.key, alias.bodyKey]).filter(Boolean)
  for (const relatedTarget of related) {
    for (const value of relatedTarget?.titles || []) {
      const alias = String(value || '').trim()
      const key = foldAlnum(alias)
      if (!key || !isStrongAlias(alias)) continue
      // A common franchise head is not a sibling identity. Only a title that adds information
      // beyond every target alias can disqualify the candidate.
      // Skip a relation alias that is only the target's shared head. A relation title that
      // extends the target with its own subtitle is precisely the positive sibling evidence.
      if (targetKeys.some((targetKey) => targetKey.includes(key))) continue
      if (forms.some((form) => form.includes(key))) {
        return { id: Number(relatedTarget.id) || null, alias }
      }
    }
  }
  return null
}

/** Strictly literal episode syntax; parser guesses are not benchmark proof. */
function statedEpisode (title) {
  const line = String(title || '')
  const sxe = /(?:^|[^A-Za-z0-9])S\d{1,2}E(\d{1,3})(?![0-9])/i.exec(line)
  if (sxe) return Number(sxe[1])
  const labelled = /(?:^|[^A-Za-z0-9])(?:EP?|Episode)\.?\s*0*(\d{1,3})(?![0-9])/i.exec(line)
  if (labelled) return Number(labelled[1])
  const xNotation = /(?:^|[^A-Za-z0-9])0*\d{1,2}x0*(\d{1,3})(?![0-9])/i.exec(line)
  if (xNotation) return Number(xNotation[1])
  const dash = /\s[-–—]\s*0*(\d{1,3})(?:v\d+)?\s*(?:[[(]|$)/.exec(line)
  return dash ? Number(dash[1]) : null
}

function statedSeasonFromXNotation (title) {
  const match = /(?:^|[^A-Za-z0-9])0*(\d{1,2})x0*\d{1,3}(?![0-9])/i.exec(String(title || ''))
  return match ? Number(match[1]) : null
}

function isStandaloneTarget (target) {
  const format = String(target?.format || '').toUpperCase()
  const episodes = Number(target?.episodes)
  const latest = Number(target?.latestAired)
  return format === 'MOVIE' || episodes === 1 || (latest === 1 && !(episodes > 1))
}

function targetIsExtra (target) {
  return ['OVA', 'ONA', 'SPECIAL'].includes(String(target?.format || '').toUpperCase())
}

function targetPart (target) {
  const explicit = Number(target?.partHint)
  if (Number.isFinite(explicit) && explicit > 1) return explicit
  for (const alias of targetAliases(target)) {
    const part = partSplitNumber(alias.title)
    if (Number.isFinite(part) && part > 1) return part
  }
  return null
}

/**
 * Verify one accepted candidate without relying on the production resolver.
 *
 * @param {{ title?: string, isPack?: boolean, seadex?: boolean, host?: string, infoHash?: string, guid?: string }} candidate
 * @param {import('./types.js').GrabTarget & { rawSearchTitles?: string[], episodes?: number, partHint?: number }} target
 */
export function verifyBenchmarkCandidate (candidate, target) {
  const title = String(candidate?.title || '')
  const conflicts = []
  const uncertainties = []
  const evidence = titleEvidence(title, target)
  const sibling = siblingEvidence(title, target)
  const allowed = new Set(allowedSearchEpisodes(target).filter((n) => Number.isFinite(n) && n > 0))
  const span = releaseEpisodeSpan(title)
  const pack = !!candidate?.isPack || !!span || /\b(?:batch|complete(?:\s+(?:series|collection))?|all\s+episodes?)\b/i.test(title)
  const episode = statedEpisode(title)
  const targetStandalone = isStandaloneTarget(target)
  const wantedSeason = Number(target?.seasonHint)
  const statedSeason = seasonTokenFromReleaseTitle(title) ?? statedSeasonFromXNotation(title)
  const seasonSpan = releaseSeasonSpan(title)
  const wantedPart = targetPart(target)
  const releasePart = partSplitNumber(title)
  const seasonZero = /\bS0*0(?:E\d{1,3}|\b)/i.test(title)
  const hasPositiveSeasonEpisode = /\bS(?:0?[1-9]|[1-9]\d)\s*(?:E|[-–—:]\s*(?:E(?:P(?:ISODE)?)?\.?\s*)?)\d{1,3}\b/i.test(title)

  if (sibling) conflicts.push(`wrong_sibling${sibling.id ? `:${sibling.id}` : ''}`)

  if (
    Number.isFinite(wantedSeason) && wantedSeason > 0 &&
    Number.isFinite(statedSeason) && statedSeason > 0 && statedSeason !== wantedSeason &&
    !(seasonSpan && wantedSeason >= seasonSpan.lo && wantedSeason <= seasonSpan.hi) &&
    !targetIsExtra(target)
  ) {
    conflicts.push('wrong_season')
  }
  if (
    Number.isFinite(wantedPart) && wantedPart > 1 &&
    Number.isFinite(releasePart) && releasePart > 0 && releasePart !== wantedPart
  ) {
    conflicts.push('wrong_part')
  }
  if (seasonZero && !hasPositiveSeasonEpisode && !targetIsExtra(target)) {
    conflicts.push('season_zero_for_non_extra')
  }
  if (
    (!Number.isFinite(wantedSeason) || wantedSeason < 1) &&
    Number.isFinite(statedSeason) && statedSeason > 1 &&
    !targetAliases(target).some((alias) => aliasDeclaresSeason(alias.title, statedSeason))
  ) {
    // Season one is commonly implicit. A target whose metadata cannot establish its season
    // must not receive credit from a release that explicitly claims a later one.
    uncertainties.push('unproven_season_for_unsuffixed_target')
  }

  let episodeEvidence = null
  if (span) {
    const covers = [...allowed].some((want) => want >= span.lo && want <= span.hi)
    if (!covers) conflicts.push('wrong_episode_span')
    else episodeEvidence = 'span_covers_target'
  } else if (episode != null) {
    if (allowed.size && !allowed.has(episode)) conflicts.push('wrong_episode')
    else episodeEvidence = 'stated_episode'
  } else if (!targetStandalone && !pack) {
    episodeEvidence = 'missing_explicit_episode'
  } else if (pack) {
    episodeEvidence = 'pack_without_parseable_span'
  } else {
    episodeEvidence = 'standalone_target'
  }

  let verdict = 'ambiguous'
  if (conflicts.length) {
    verdict = 'contradicted'
  } else if (
    evidence &&
    uncertainties.length === 0 &&
    episodeEvidence !== 'missing_explicit_episode' &&
    episodeEvidence !== 'pack_without_parseable_span'
  ) {
    verdict = 'verified'
  }

  return {
    key: String(candidate?.infoHash || candidate?.guid || title),
    title,
    host: candidate?.host || null,
    seadex: !!candidate?.seadex,
    isPack: pack,
    verdict,
    // SeaDex's query is pinned to the AniList id, but the benchmark has not yet captured the
    // exact selected file. It is supporting provenance, never sufficient proof by itself.
    evidence: [candidate?.seadex ? 'source_id_pinned' : null, evidence?.kind, episodeEvidence].filter(Boolean),
    matchedAlias: evidence?.alias || null,
    siblingAlias: sibling?.alias || null,
    statedSeason: Number.isFinite(statedSeason) ? statedSeason : null,
    statedEpisode: Number.isFinite(episode) ? episode : null,
    episodeSpan: span || null,
    conflicts,
    uncertainties
  }
}

/**
 * Persistable verification ledger for every accepted benchmark row.
 *
 * `confirmed_clean` is deliberately strict: an entry is only clean when every torrent row
 * the production matcher accepted can be independently verified. The benchmark report also
 * exposes "verified availability" (one proven usable candidate) as a separate, weaker fact.
 */
export function verifyBenchmarkAccepts (accepted, target) {
  const candidates = (accepted || []).map((candidate) => verifyBenchmarkCandidate(candidate, target))
  const torrent = candidates.filter((candidate) => !candidate.seadex)
  const counts = {
    verified: torrent.filter((candidate) => candidate.verdict === 'verified').length,
    ambiguous: torrent.filter((candidate) => candidate.verdict === 'ambiguous').length,
    contradicted: torrent.filter((candidate) => candidate.verdict === 'contradicted').length,
    seadexVerified: candidates.filter((candidate) => candidate.seadex && candidate.verdict === 'verified').length,
    uncertain: torrent.filter((candidate) => candidate.uncertainties?.length).length
  }
  let entryVerdict = 'no_torrent_accept'
  if (torrent.length) {
    if (counts.contradicted) entryVerdict = 'unsafe_accept'
    else if (counts.verified && !counts.ambiguous) entryVerdict = 'confirmed_clean'
    else if (counts.verified) entryVerdict = 'confirmed_with_ambiguous'
    else entryVerdict = 'ambiguous_only'
  }
  return {
    version: BENCHMARK_VERIFIER_VERSION,
    entryVerdict,
    counts,
    candidates
  }
}
