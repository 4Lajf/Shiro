import { isLatinSearchable } from './titleNormalize.js'
import { allowedSearchEpisodes, preferredSearchEpisode } from './episodeMapping.js'

const DEFAULT_MAX = 3

/**
 * @typedef {Object} SearchQuerySpec
 * @property {string} q
 * @property {'preferred_episode'|'group_hint'|'alt_episode'|'alt_title'} role
 * @property {string} label
 * @property {number} [episode]
 * @property {string} [groupHint]
 */

/**
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} settings
 * @param {{ maxQueries?: number }} [opts]
 * @returns {SearchQuerySpec[]}
 */
export function buildSearchQueries (target, settings, opts = {}) {
  const maxQueries = Math.max(1, Number(opts.maxQueries) || DEFAULT_MAX)
  const allowed = allowedSearchEpisodes(target)
  const preferredEp = preferredSearchEpisode(target)
  const group = target.preferredGroup || settings.groups?.[0]
  const res = target.resolution || settings.resolution
  const bases = (target.searchQueries?.length ? target.searchQueries : target.titles)
    .filter(isLatinSearchable)
    .slice(0, 4)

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

  if (bases[0] && preferredEp) {
    push(`${bases[0]} ${epForms(preferredEp).bare}`, {
      role: 'preferred_episode',
      label: `Broad search for preferred episode ${preferredEp}`,
      episode: preferredEp
    })
  }
  if (bases[0] && preferredEp && group) {
    push(`${bases[0]} ${epForms(preferredEp).pad} ${group}`, {
      role: 'group_hint',
      label: `Nyaa hint for “${group}” — search bias only, does not force the match`,
      episode: preferredEp,
      groupHint: group
    })
  } else if (bases[0] && preferredEp && res) {
    push(`${bases[0]} ${epForms(preferredEp).pad} ${res}`, {
      role: 'preferred_episode',
      label: `Broad search with resolution hint ${res}`,
      episode: preferredEp
    })
  }
  const altEp = allowed.find((n) => n !== preferredEp)
  if (bases[0] && altEp != null) {
    push(`${bases[0]} ${epForms(altEp).bare}`, {
      role: 'alt_episode',
      label: `Fallback search for alternate episode ${altEp}`,
      episode: altEp
    })
  } else if (bases[1] && preferredEp) {
    push(`${bases[1]} ${epForms(preferredEp).bare}`, {
      role: 'alt_title',
      label: `Fallback search with alternate title · ep ${preferredEp}`,
      episode: preferredEp
    })
  }

  return out.slice(0, maxQueries)
}
