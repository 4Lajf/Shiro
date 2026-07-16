/**
 * Title override helpers (per-show + optional global exact-match map).
 * Escape hatch for AL ↔ Nyaa naming drift beyond fold/normalize.
 */
import { getSeasonalSettings } from '../settings.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:overrides')
const GLOBAL_KEY = 'seasonalTitleOverrides'
const GLOBAL_URL = 'https://raw.githubusercontent.com/4Lajf/MoeDownloader-assets/refs/heads/main/title-overrides.jsonc'
const CACHE_TTL_MS = 6 * 60 * 60 * 1000

/** @type {{ exact: Record<string, string>, anilist: Record<string, string>, fetchedAt: number } | null} */
let globalCache = null
let fetchPromise = null

/**
 * Strip // and /* comments from JSONC.
 * @param {string} text
 */
export function parseJSONC (text) {
  let clean = String(text || '').replace(/("(?:[^"\\]|\\.)*")|\/\/.*$/gm, (m, s) => s || '')
  clean = clean.replace(/("(?:[^"\\]|\\.)*")|\/\*[\s\S]*?\*\//g, (m, s) => s || '')
  return JSON.parse(clean)
}

function loadLocal () {
  try {
    const raw = localStorage.getItem(GLOBAL_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function saveLocal (data) {
  try {
    localStorage.setItem(GLOBAL_KEY, JSON.stringify(data))
  } catch (_) {}
}

/**
 * Soft-load global overrides (best-effort; never blocks AutoGrab).
 */
export async function ensureTitleOverrides () {
  if (globalCache && Date.now() - globalCache.fetchedAt < CACHE_TTL_MS) return globalCache
  const local = loadLocal()
  if (local && Date.now() - (local.fetchedAt || 0) < CACHE_TTL_MS) {
    globalCache = local
    return globalCache
  }
  if (fetchPromise) return fetchPromise

  fetchPromise = (async () => {
    try {
      const res = await fetch(GLOBAL_URL, { cache: 'no-cache' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = parseJSONC(await res.text())
      const exact = data?.overrides?.exact_match || {}
      /** @type {Record<string, string>} */
      const anilist = {}
      const specific = data?.overrides?.anilist_specific || {}
      for (const [id, row] of Object.entries(specific)) {
        if (row?.override_title) anilist[id] = row.override_title
      }
      globalCache = { exact, anilist, fetchedAt: Date.now() }
      saveLocal(globalCache)
      debug(`overrides loaded (exact=${Object.keys(exact).length})`)
      return globalCache
    } catch (e) {
      debug('override fetch failed', e)
      globalCache = local || { exact: {}, anilist: {}, fetchedAt: Date.now() }
      return globalCache
    } finally {
      fetchPromise = null
    }
  })()

  return fetchPromise
}

/**
 * Apply title overrides to a release / search title.
 * @param {string} title
 * @param {{ anilistId?: number, releaseGroup?: string }} [opts]
 */
export async function applyTitleOverrides (title, opts = {}) {
  if (!title) return title
  const settings = getSeasonalSettings()
  const per = opts.anilistId != null ? settings.perShow?.[opts.anilistId] : null

  // Per-show overrides are search/match extras, not renames of release titles.
  // Global exact_match renames release stems → AL-friendly forms.
  await ensureTitleOverrides()
  const g = globalCache
  if (g?.anilist && opts.anilistId != null && g.anilist[String(opts.anilistId)]) {
    return g.anilist[String(opts.anilistId)]
  }
  if (g?.exact?.[title]) return g.exact[title]

  // Case-insensitive exact
  if (g?.exact) {
    const lower = title.toLowerCase()
    for (const [from, to] of Object.entries(g.exact)) {
      if (from.toLowerCase() === lower) return to
    }
  }

  void per
  return title
}

/**
 * Extra title strings for a media id (per-show + anilist-specific global).
 * @param {number} anilistId
 * @returns {Promise<string[]>}
 */
export async function overrideTitlesFor (anilistId) {
  const settings = getSeasonalSettings()
  const per = settings.perShow?.[anilistId]?.titleOverrides || []
  await ensureTitleOverrides()
  const global = globalCache?.anilist?.[String(anilistId)]
  return [...new Set([...(per || []), ...(global ? [global] : [])].filter(Boolean))]
}
