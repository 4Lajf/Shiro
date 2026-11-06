/**
 * Whether NZB candidates can actually be downloaded with the current settings.
 *
 * Indexers (aniNZB / ameNZB) can be on while SABnzbd/NZBGet and the built-in NNTP
 * provider are unconfigured. Picking those NZBs used to claim the episode and then
 * fail at enqueue — and the download matrix scored them as selection failures.
 */
import { servedNzbIdentity } from './usenetIndexers.js'
import { nzbDownloadUrl } from './nzbDelivery.js'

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
 * Why this viewer cannot download a Usenet post the release index served (port audit 9 G1/G3), or null when it can. A post is judged by
 * the link the app itself builds for it (nzbDelivery.js `nzbDownloadUrl`, port audit 9 G6: a served row's own `nzbUrl` / `link` is never
 * used; only an installed extension's own NZB row keeps its link):
 * - `usenet_not_ready`: Usenet is off, or no download client is set up (`usenetDownloadReady`), so enqueue would fail every poll;
 * - `usenet_key_missing`: the post is on the one site that needs the viewer's own key (ameNZB) and none is set. Only the key's presence
 *   is read; the key never leaves the settings;
 * - `usenet_unnamed`: a served post the app has no way to name (no `{ indexer, id }` it can build a link from).
 * @param {{ nzb?: any, nzbUrl?: string, link?: string, served?: any, releaseIndex?: any } | null | undefined} item a served NZB item
 *   (`releaseIndexSearch.js`, `itemOfRankRow`) or a modal row
 * @param {any} usenet `settings.seasonal.usenet`
 * @returns {'usenet_not_ready' | 'usenet_key_missing' | 'usenet_unnamed' | null}
 */
export function nzbBlockedReason (item, usenet) {
  if (!usenetDownloadReady(usenet)) return 'usenet_not_ready'
  if (nzbDownloadUrl(item, usenet)) return null
  return servedNzbIdentity(item?.nzb) ? 'usenet_key_missing' : 'usenet_unnamed'
}

/**
 * Why a release in the search modal cannot be downloaded over Usenet here, in the card's plain words (owner 2026-11-06: "Usenet should
 * still answer but the app failing every check is a bug becuase that cant be downloaded without creds and app should know about it but
 * it should not impede the display of such media"), or null when it can: the row stays listed, its chip says what is missing, and its
 * Usenet download is refused with these words. A torrent row is never blocked (its Usenet copy is the card's second route).
 * @param {{ kind?: string, nzb?: any, nzbUrl?: string, link?: string } | null | undefined} row a modal row (rankedModal.js `modalRowOf`)
 * @param {any} usenet `settings.seasonal.usenet`
 * Only ameNZB needs a key of the viewer's own, so the words name it (plain words, no "indexer": owner 2026-11-06).
 * @returns {{ reason: 'usenet_not_ready' | 'usenet_key_missing' | 'usenet_unnamed', label: string } | null}
 */
export function nzbRowBlocked (row, usenet) {
  if (row?.kind !== 'nzb') return null
  const reason = nzbBlockedReason(row, usenet)
  if (!reason) return null
  const label = reason === 'usenet_not_ready' ? 'Needs Usenet set up' : reason === 'usenet_key_missing' ? 'Needs your ameNZB key' : "Can't be downloaded here"
  return { reason, label }
}
