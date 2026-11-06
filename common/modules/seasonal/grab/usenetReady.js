/**
 * Whether NZB candidates can actually be downloaded with the current settings.
 *
 * Indexers (aniNZB / ameNZB) can be on while SABnzbd/NZBGet and the built-in NNTP
 * provider are unconfigured. Picking those NZBs used to claim the episode and then
 * fail at enqueue — and the download matrix scored them as selection failures.
 */
import { servedNzbUrl } from './usenetIndexers.js'

/**
 * @param {import('../types.js').SeasonalSettings['usenet'] | null | undefined} usenet
 * @returns {boolean}
 */
export function usenetDownloadReady (usenet) {
  if (!usenet?.enabled) return false
  const key = String(usenet.clientApiKey || '').trim()
  const url = String(usenet.clientUrl || '').trim()
  if (key && url) return true
  const provider = usenet.provider || {}
  const host = String(provider.host || '').trim()
  const user = String(provider.user || '').trim()
  // Password may be empty on some providers; host + user is the minimum to dial NNTP.
  return !!(host && user)
}

/**
 * Why this viewer cannot download a Usenet post the release index served (port audit 9 G1/G3), or null when it can:
 * - `usenet_not_ready`: Usenet is off, or no download client is set up (`usenetDownloadReady`), so enqueue would fail every poll;
 * - `usenet_key_missing`: the post is on an indexer that needs the viewer's own key (ameNZB) and none is set, so no link can be
 *   built (`servedNzbUrl`). Only the key's presence is read; the key never leaves the settings.
 * An NZB item with its own link (`nzbUrl` / `link`) needs no built link.
 * @param {{ nzb?: any, nzbUrl?: string, link?: string } | null | undefined} item a served NZB item (`releaseIndexSearch.js`, `itemOfRankRow`)
 * @param {any} usenet `settings.seasonal.usenet`
 * @returns {'usenet_not_ready' | 'usenet_key_missing' | null}
 */
export function nzbBlockedReason (item, usenet) {
  if (!usenetDownloadReady(usenet)) return 'usenet_not_ready'
  if (item?.nzbUrl || item?.link) return null
  return servedNzbUrl(item?.nzb, usenet) ? null : 'usenet_key_missing'
}
