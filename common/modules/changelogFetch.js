/**
 * Deduplicated, rate-safe GitHub Releases fetcher for Changelog.svelte (item 11.31).
 *
 * - Coalesces concurrent requests (boot, updateChannel subscription, online event) into one in-flight fetch.
 * - Treats HTTP 404 cleanly as an empty list (no throw, no retry storm) with a negative-cache cooldown.
 * - A failed read keeps the entries of the last good one, and can be asked again at once when the connection is back (`afterFailure`).
 * - Guards against non-OK responses and non-array JSON bodies so `mapLogs` never throws `json.map is not a function`.
 */

import { fetchWithin } from './timeLimit.js'

export const CHANGELOG_COOLDOWN_MS = 5 * 60_000
export const CHANGELOG_NOT_FOUND_COOLDOWN_MS = 30 * 60_000

/**
 * Maps GitHub release API response to simplified changelog entries.
 * @param {unknown} json
 * @returns {Array<{ body: string, version: string, date: string, assets: any[], url: string, prerelease: boolean }>}
 */
export function mapLogs (json) {
  if (!Array.isArray(json)) return []
  return json.map(({ body, tag_name: version, published_at: date, assets, html_url: url, prerelease }) => ({
    body,
    version,
    date,
    assets,
    url,
    prerelease
  }))
}

/**
 * @param {{
 *   fetchFn?: typeof fetch,
 *   url?: string,
 *   now?: () => number,
 *   cooldownMs?: number,
 *   notFoundCooldownMs?: number,
 *   timeoutMs?: number,
 *   onTransientError?: (error: any) => void
 * }} [opts]
 */
export function createChangelogFetcher ({
  fetchFn = globalThis.fetch,
  url = 'https://api.github.com/repos/4Lajf/Shiro/releases',
  now = Date.now,
  cooldownMs = CHANGELOG_COOLDOWN_MS,
  notFoundCooldownMs = CHANGELOG_NOT_FOUND_COOLDOWN_MS,
  timeoutMs = 20_000,
  onTransientError = null
} = {}) {
  /** @type {Promise<ReturnType<typeof mapLogs>> | null} */
  let inFlight = null
  /** @type {{ entries: ReturnType<typeof mapLogs>, at: number, status: 'ok' | 'not_found' | 'error' } | null} */
  let cached = null

  const failed = (error) => {
    cached = { entries: cached?.entries ?? [], at: now(), status: 'error' }
    onTransientError?.(error)
    return cached.entries
  }

  return {
    fetchReleases ({ force = false, afterFailure = false } = {}) {
      if (inFlight) return inFlight
      if (!force && cached && !(afterFailure && cached.status === 'error')) {
        const ttl = cached.status === 'not_found' ? notFoundCooldownMs : cooldownMs
        if (now() - cached.at < ttl) return Promise.resolve(cached.entries)
      }
      inFlight = (async () => {
        try {
          const response = await fetchWithin(timeoutMs, url, {}, fetchFn)
          if (response.status === 404) {
            cached = { entries: [], at: now(), status: 'not_found' }
            return []
          }
          if (!response.ok) return failed(new Error(`Changelog request failed (${response.status})`))
          const json = await response.json()
          if (!Array.isArray(json)) return failed(new Error('Changelog answer is no list'))
          const entries = mapLogs(json)
          cached = { entries, at: now(), status: 'ok' }
          return entries
        } catch (error) {
          return failed(error)
        } finally {
          inFlight = null
        }
      })()
      return inFlight
    },
    state: () => ({ inFlight: !!inFlight, status: cached?.status ?? null, count: cached?.entries?.length ?? 0 })
  }
}
