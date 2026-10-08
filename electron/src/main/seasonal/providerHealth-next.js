/** Node-safe provider failure policy shared by production adapters and the audit transport. */
import { validateSeederScrapeReceipt } from '../../../../common/modules/seasonal/grab/seederScrape.js'
export const PROVIDER_BACKOFF_VERSION = 'provider-backoff-v1'
export function providerFailureKind (error) {
  const message = String(error?.message || error || '')
  if (/timeout|deadline_aborted|ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN|network|socket/i.test(message)) return 'timeout_or_network'
  if (/HTTP (?:5\d\d|429)/.test(message)) return 'http_transient'
  if (/invalid_tokyotosho_rss_response/.test(message)) return 'malformed_response'
  return null
}

/** No sleeping and one half-open request. State survives individual title/run resets. */
export function createProviderBackoff ({ now = Date.now, threshold = 2, baseMs = 60_000, maxMs = 15 * 60_000 } = {}) {
  const states = new Map()
  return {
    enter (provider) {
      const state = states.get(provider)
      if (!state || state.failures < threshold) return null
      if (now() < state.retryAt || state.probing) {
        const error = Object.assign(new Error(`provider_backoff:${provider}`), { code: 'PROVIDER_BACKOFF',
          providerBackoff: { version: PROVIDER_BACKOFF_VERSION, provider, failures: state.failures,
            reason: state.reason, openedAt: state.openedAt, retryAt: state.retryAt, observedAt: now(), probing: !!state.probing } })
        throw error
      }
      state.probing = true
      return { halfOpen: true }
    },
    success (provider) { states.delete(provider) },
    failure (provider, error) {
      if (error?.code === 'PROVIDER_BACKOFF') return
      const reason = providerFailureKind(error)
      if (!reason) { states.delete(provider); return }
      const old = states.get(provider)
      const failures = (old?.failures || 0) + 1
      const delay = Math.min(maxMs, baseMs * 2 ** Math.min(10, Math.max(0, failures - threshold)))
      states.set(provider, { failures, reason, openedAt: now(), retryAt: now() + delay, probing: false })
    }
  }
}

/** A provider's optional failure cannot prove an empty search, or supply absent file evidence. */
export async function sourceDeliveryHealth (sourceHealth, selection, { torrentPayload = null } = {}) {
  if (sourceHealth?.verdict === 'healthy') return { version: 'source-delivery-health-v1', verdict: 'healthy', discoveryComplete: true, failures: [] }
  const file = selection?.selectedFileVerification
  const finality = selection?.operationalFinality
  const indexes = file?.deliverySelectedFileIndexes
  const hash = String(selection?.selected?.infoHash || '').toLowerCase()
  const fileProven = selection?.ok === true && /^[a-f\d]{40}$/.test(hash) && file?.verification?.verdict === 'verified' &&
    file?.fetchStatus === 'fetched' && String(file?.manifest?.infoHash || '').toLowerCase() === hash &&
    /^[a-f\d]{64}$/i.test(file?.torrentSha256 || '') && /^[a-f\d]{64}$/i.test(file?.manifestSha256 || '') &&
    Array.isArray(file?.manifest?.files) && Array.isArray(indexes) && indexes.length > 0 &&
    new Set(indexes).size === indexes.length && indexes.every(index => Number.isInteger(index) && index >= 0 && index < file.manifest.files.length)
  let measured = finality?.verdict === 'verified_measured_seeders' && finality.reason === 'source_measured_live_seeders' &&
    Number.isFinite(finality.seeders) && finality.seeders > 0 && selection?.selected?.seeders != null && Number(selection?.selected?.seeders) === finality.seeders
  if (!measured && selection?.selected?.seeders == null && finality?.verdict === 'verified_tracker_seeders' &&
      finality.reason === 'tracker_measured_live_seeders' && file?.seederScrape?.hashes?.includes(hash)) {
    const scrape = await validateSeederScrapeReceipt(file.seederScrape, file.seederScrape.hashes, { torrentPayload })
    measured = scrape.ok && scrape.counts.get(hash) > 0 && scrape.counts.get(hash) === finality.seeders
  }
  return { version: 'source-delivery-health-v1', verdict: fileProven && measured ? 'optional_source_degraded' : 'unproven',
    discoveryComplete: false, failures: sourceHealth?.failures || [], fileProven, measuredSeeders: measured }
}

/** The API uses an identical, path-specific JSON error for absent indexed works. An
 * independently successful response from the same route family is mandatory to distinguish
 * this from an unavailable route. Unknown/generic 404 responses never become empty results. */
export function tsukihimeRoute (rawUrl) {
  try {
    const url = new URL(rawUrl)
    if (url.origin !== 'https://api.tsukihime.org') return null
    if (/^\/v1\/animes\/anilist\/\d+$/.test(url.pathname)) return 'anilist'
    if (/^\/v1\/animes\/anidb\/\d+$/.test(url.pathname)) return 'anidb'
    if (/^\/v1\/animes\/\d+\/episodes\/\d+$/.test(url.pathname)) return 'episode'
  } catch {}
  return null
}
export function tsukihimeSemantic404 (url, status, text, control) {
  const route = tsukihimeRoute(url)
  if (status !== 404 || !route || !control || control.route !== route || control.valid !== true) return false
  try {
    const body = JSON.parse(text)
    return Object.keys(body).length === 1 && body.detail === `Tsukihime API Error: URL '/api${new URL(url).pathname}' does not exist.`
  } catch { return false }
}
