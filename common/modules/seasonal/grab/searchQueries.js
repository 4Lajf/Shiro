/**
 * Compatibility surface for grab search queries.
 * Live Nyaa path: baseline OR escalate, then hybrid cheap stems on miss.
 */
export {
  createSimpleTitles,
  buildCheapSearchQueries,
  buildExpandSearchQueries
} from './simpleSearchQueries.js'

export {
  createBaselineTitles,
  buildBaselineOrQuery,
  buildBaselineOrSearchSpecs,
  rawTitlesFromTarget
} from './baselineOrSearch.js'

import { buildBaselineOrSearchSpecs } from './baselineOrSearch.js'
import { buildCheapSearchQueries } from './simpleSearchQueries.js'

/**
 * Production-reachable Nyaa specs (same as cascade OR wave).
 * Pass `includeHybrid: true` or `wave: 'all'` to append miss-fallback cheap stems.
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} [settings]
 * @param {{ maxQueries?: number, wave?: 'cheap'|'all'|'or'|'hybrid', maxTitles?: number, includeHybrid?: boolean }} [opts]
 * @returns {Array<{ q: string, role: string, label?: string, episode?: number, wave?: string }>}
 */
export function buildSearchQueries (target, settings, opts = {}) {
  // Title count is bounded by query length inside buildBaselineOrQuery; callers only
  // pass maxTitles to deliberately narrow it.
  const orSpecs = buildBaselineOrSearchSpecs(target, {
    maxTitles: Number(opts.maxTitles) || undefined,
    includeAbsolute: true
  })
  if (opts.wave === 'cheap') {
    return orSpecs.filter((s) => s.role === 'or_episode').slice(0, 1)
  }
  if (opts.wave === 'or') return orSpecs

  const wantHybrid = opts.includeHybrid === true || opts.wave === 'all' || opts.wave === 'hybrid'
  if (!wantHybrid) return orSpecs

  const hybridMax = Number(target.seasonHint) > 1 ? 3 : 2
  const hybrid = buildCheapSearchQueries(target, settings || {}, { maxQueries: hybridMax }).map((s) => ({
    ...s,
    role: `hybrid_${s.role}`,
    wave: 'hybrid'
  }))
  if (opts.wave === 'hybrid') return hybrid
  const seen = new Set(orSpecs.map((s) => s.q))
  return [...orSpecs, ...hybrid.filter((s) => s.q && !seen.has(s.q))]
}
