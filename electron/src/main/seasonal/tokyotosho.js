/**
 * Tokyo Toshokan — miss-only escalation.
 *
 * Its search is AND-of-terms with no category equivalent to Nyaa's `1_2`, so none of the
 * phrase-OR ladder transfers: it gets one plain title and returns more rows the resolver
 * has to throw away. That trade only pays off where Nyaa is thin, which is the old
 * catalog — it carries `[Mangamannn] Slayers (1995) [DVD R2 Remux]`, which Nyaa's feed
 * never surfaced.
 */
import Debug from 'debug'
import { fetchText, createTtlCache } from './http.js'
import { parseTokyoToshoFeed, tokyoToshoUrl } from './tokyotoshoParse.js'
import { createProviderBackoff } from './providerHealth.js'

const debug = Debug('ui:seasonal:tokyotosho')
const cache = createTtlCache(5 * 60 * 1000)
const providerBackoff = createProviderBackoff()

export { parseTokyoToshoFeed, tokyoToshoUrl } from './tokyotoshoParse.js'

/**
 * @param {{ q?: string, raws?: boolean }} opts
 * @returns {Promise<import('../../../../common/modules/seasonal/grab/types.js').NyaaItem[]>}
 */
export async function searchTokyoTosho (opts = {}) {
  const url = tokyoToshoUrl(opts)
  if (!url) return []
  const cached = cache.get(url)
  if (cached) return cached
  try {
    providerBackoff.enter('tokyotosho')
    const out = parseTokyoToshoFeed(await fetchText(url, { timeoutMs: 20000, retries: 0 }))
    providerBackoff.success('tokyotosho')
    cache.set(url, out)
    return out
  } catch (e) {
    providerBackoff.failure('tokyotosho', e)
    debug('tokyotosho failed', e?.message || e)
    throw e
  }
}
